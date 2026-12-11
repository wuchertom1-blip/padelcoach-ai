import {
  type AutomationAction,
  type Condition,
  type EventContext,
  type Trigger,
  evaluateConditions,
  formatEuros,
  renderMessage,
} from "@padelcoach/core";
import { HTTPException } from "hono/http-exception";
import { DateTime } from "luxon";
import type { Deps } from "../context.js";
import { bookingToken, coachEmail } from "./booking.js";
import { announcementText } from "./broadcasts.js";
import { manageUrl, sendEmail } from "./notify.js";
import { accountOf, ensureConversation, sendInConversation, sendTemplate, windowOpen } from "./whatsapp.js";

/**
 * Automation engine: each enabled automation looks for its trigger's events, checks the conditions,
 * then acts (or proposes the action to the coach). automation_runs.dedupe_key makes every event
 * run once, however often the job runs and on however many instances.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export interface AutomationRow {
  id: string;
  coachId: string;
  name: string;
  trigger: Trigger;
  conditions: Condition[];
  action: AutomationAction;
  requireApproval: boolean;
}

interface AutoEvent {
  key: string;
  studentId?: string;
  lessonId?: string;
  bookingId?: string;
  ctx: EventContext;
}

interface CoachInfo {
  id: string;
  displayName: string;
  slug: string;
  timezone: string;
  reviewUrl: string | null;
}

// ---------------------------------------------------------------------------
// Events per trigger
// ---------------------------------------------------------------------------

async function studentCtx(deps: Deps, coachId: string, studentId: string) {
  const [s] = await deps.sql`
    select s.first_name, s.email, cs.whatsapp_consent_at,
           (select count(*)::int from bookings b join lessons l on l.id = b.lesson_id
            where b.student_id = s.id and b.coach_id = ${coachId} and b.status in ('booked', 'attended') and l.status <> 'cancelled'
              and l.ends_at <= now()) as lesson_count
    from students s join coach_students cs on cs.student_id = s.id and cs.coach_id = ${coachId}
    where s.id = ${studentId}`;
  if (!s) return null;
  return { firstName: s.firstName as string, lessonCount: s.lessonCount as number, whatsappConsent: Boolean(s.whatsappConsentAt), hasEmail: Boolean(s.email) };
}

async function lessonEvents(deps: Deps, a: AutomationRow, coach: CoachInfo, from: Date, to: Date): Promise<AutoEvent[]> {
  const rows = await deps.sql`
    select l.id as lesson_id, l.ends_at, b.id as booking_id, b.student_id, st.name as session_name, st.max_students, ce.name as center_name,
           exists (select 1 from lesson_notes n where n.lesson_id = l.id and n.student_id = b.student_id and n.visibility = 'shared') as shared_note
    from lessons l
    join bookings b on b.lesson_id = l.id and b.status in ('booked', 'attended')
    join session_types st on st.id = l.session_type_id
    join centers ce on ce.id = l.center_id
    where l.coach_id = ${a.coachId} and l.status <> 'cancelled' and l.ends_at > ${from.toISOString()} and l.ends_at <= ${to.toISOString()}`;
  const out: AutoEvent[] = [];
  for (const r of rows) {
    const student = await studentCtx(deps, a.coachId, r.studentId as string);
    if (!student) continue;
    out.push({
      key: `${a.id}:${r.lessonId as string}:${r.studentId as string}`,
      studentId: r.studentId as string,
      lessonId: r.lessonId as string,
      bookingId: r.bookingId as string,
      ctx: {
        student,
        lesson: {
          sessionName: r.sessionName as string,
          centerName: r.centerName as string,
          hasSharedNote: Boolean(r.sharedNote),
          isGroup: (r.maxStudents as number) > 1,
          date: DateTime.fromJSDate(new Date(r.endsAt as string)).setZone(coach.timezone).setLocale("fr").toFormat("d LLLL"),
        },
      },
    });
  }
  return out;
}

async function eventsFor(deps: Deps, a: AutomationRow, coach: CoachInfo, now: Date): Promise<AutoEvent[]> {
  const t = a.trigger;
  switch (t.type) {
    case "lesson_ended": {
      // Window of 2 days: a job that did not run for a while catches up, older lessons are ignored.
      const to = new Date(now.getTime() - t.delayHours * HOUR);
      return lessonEvents(deps, a, coach, new Date(to.getTime() - 2 * DAY), to);
    }
    case "nth_lesson": {
      const to = new Date(now.getTime() - t.delayHours * HOUR);
      const events = await lessonEvents(deps, a, coach, new Date(to.getTime() - 2 * DAY), to);
      // The n-th lesson: count lessons ended up to this one.
      const out: AutoEvent[] = [];
      for (const e of events) {
        const [{ n }] = (await deps.sql`
          select count(*)::int as n from bookings b join lessons l on l.id = b.lesson_id
          where b.student_id = ${e.studentId!} and b.coach_id = ${a.coachId} and b.status in ('booked', 'attended') and l.status <> 'cancelled'
            and l.ends_at <= (select ends_at from lessons where id = ${e.lessonId!})`) as unknown as [{ n: number }];
        if (n === t.n) out.push({ ...e, key: `${a.id}:${e.studentId}` });
      }
      return out;
    }
    case "student_inactive": {
      const rows = await deps.sql`
        select s.id, max(l.ends_at) as last_at
        from coach_students cs join students s on s.id = cs.student_id
        join bookings b on b.student_id = s.id and b.coach_id = cs.coach_id and b.status in ('booked', 'attended')
        join lessons l on l.id = b.lesson_id and l.status <> 'cancelled'
        where cs.coach_id = ${a.coachId} and cs.archived_at is null
        group by s.id
        having max(l.ends_at) < ${new Date(now.getTime() - t.days * DAY).toISOString()}
           and max(l.ends_at) > ${new Date(now.getTime() - (t.days + 60) * DAY).toISOString()}`;
      const out: AutoEvent[] = [];
      for (const r of rows) {
        const student = await studentCtx(deps, a.coachId, r.id as string);
        if (!student) continue;
        // One relaunch per inactivity period (a new lesson starts a new period).
        out.push({ key: `${a.id}:${r.id as string}:${new Date(r.lastAt as string).toISOString().slice(0, 10)}`, studentId: r.id as string, ctx: { student } });
      }
      return out;
    }
    case "weekly": {
      const local = DateTime.fromJSDate(now).setZone(coach.timezone);
      const [hh, mm] = t.time.split(":").map(Number);
      const at = local.set({ hour: hh, minute: mm, second: 0, millisecond: 0 });
      if (local.weekday !== t.weekday || local < at || local >= at.plus({ hours: 3 })) return [];
      return [{ key: `${a.id}:${local.toISODate()}`, ctx: {} }];
    }
  }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

async function messageValues(deps: Deps, coach: CoachInfo, e: AutoEvent) {
  return {
    prenom: e.ctx.student?.firstName ?? "",
    coach: coach.displayName,
    seance: e.ctx.lesson?.sessionName ?? "",
    date: e.ctx.lesson?.date ?? "",
    lien_reservation: `${deps.env.APP_PUBLIC_URL}/c/${coach.slug}`,
    lien_compte_rendu: e.bookingId ? manageUrl(deps, bookingToken(deps, e.bookingId)) : "",
    lien_avis: coach.reviewUrl ?? `${deps.env.APP_PUBLIC_URL}/c/${coach.slug}`,
  };
}

/** WhatsApp when the student agreed and the number is connected (template outside the 24 h window), email otherwise. */
export async function messageStudent(
  deps: Deps,
  coach: CoachInfo,
  studentId: string,
  text: string,
  opts: { channel: "auto" | "whatsapp" | "email"; subject?: string; dedupeKey: string },
): Promise<string> {
  const [s] = await deps.sql`
    select s.first_name, s.email, s.phone, cs.whatsapp_consent_at from students s
    join coach_students cs on cs.student_id = s.id and cs.coach_id = ${coach.id} where s.id = ${studentId}`;
  if (!s) throw new Error("Élève introuvable");
  if (opts.channel !== "email" && s.whatsappConsentAt && s.phone) {
    const account = await accountOf(deps, coach.id);
    if (account) {
      const conv = await ensureConversation(deps, coach.id, s.phone as string);
      if (windowOpen(conv)) {
        await sendInConversation(deps, account, conv, { type: "text", text }, { author: "system" });
      } else {
        await sendTemplate(deps, coach.id, s.phone as string, { name: "message_du_coach", params: [coach.displayName, text] }, `wa:${opts.dedupeKey}`);
      }
      return "whatsapp";
    }
  }
  if (opts.channel === "whatsapp") throw new Error("WhatsApp indisponible pour cet élève (accord ou numéro manquant)");
  if (!s.email) throw new Error("Ni WhatsApp ni email pour cet élève");
  await sendEmail(deps, {
    coachId: coach.id,
    kind: "automation_message",
    to: s.email as string,
    subject: opts.subject ?? `Un message de ${coach.displayName}`,
    text: `${text}\n\n${coach.displayName} · via PadelCoach AI`,
    dedupeKey: opts.dedupeKey,
  });
  return "email";
}

/** The coach's week in a few lines, plus what is coming. */
export async function weeklyRecap(deps: Deps, coachId: string, now = new Date()): Promise<string> {
  const [c] = await deps.sql`select timezone, slug from coaches where id = ${coachId}`;
  const zone = c!.timezone as string;
  const local = DateTime.fromJSDate(now).setZone(zone);
  const weekStart = local.startOf("week");
  const from = weekStart.toUTC().toISO()!;
  const to = weekStart.plus({ weeks: 1 }).toUTC().toISO()!;
  const [w] = await deps.sql`
    select count(distinct l.id)::int as lessons, count(b.id)::int as students
    from lessons l left join bookings b on b.lesson_id = l.id and b.status in ('booked', 'attended')
    where l.coach_id = ${coachId} and l.status <> 'cancelled' and l.starts_at >= ${from} and l.starts_at < ${to} and l.starts_at <= ${now.toISOString()}`;
  const [paid] = await deps.sql`
    select coalesce(sum(amount_cents - platform_fee_cents), 0)::int as cents from payments
    where coach_id = ${coachId} and status = 'succeeded' and paid_at >= ${from} and paid_at < ${to}`;
  const [unpaid] = await deps.sql`
    select count(*)::int as n, coalesce(sum(b.price_cents), 0)::int as cents from bookings b join lessons l on l.id = b.lesson_id
    where b.coach_id = ${coachId} and b.payment_status = 'pending' and l.status <> 'cancelled' and l.starts_at <= ${now.toISOString()}
      and (b.status in ('booked', 'attended', 'no_show') or (b.status = 'cancelled' and b.late_cancel))`;
  const [next] = await deps.sql`
    select count(*)::int as lessons, count(*) filter (where court_status = 'to_book')::int as courts from lessons
    where coach_id = ${coachId} and status in ('scheduled', 'confirmed') and starts_at >= ${to} and starts_at < ${weekStart.plus({ weeks: 2 }).toUTC().toISO()!}`;
  const free = await announcementText(deps, coachId, { horizonDays: 7, now });
  const lines = [
    `Ta semaine : ${w!.lessons as number} cours, ${w!.students as number} élèves, ${formatEuros(paid!.cents as number)} encaissés.`,
    (unpaid!.n as number) ? `À encaisser : ${unpaid!.n as number} cours, ${formatEuros(unpaid!.cents as number)}.` : "Aucun impayé 👌",
    `La semaine prochaine : ${next!.lessons as number} cours${(next!.courts as number) ? `, ${next!.courts as number} terrain(s) à réserver` : ""}, ${free.count} créneaux encore libres.`,
    free.count ? `Pense à les annoncer : ${deps.env.APP_PUBLIC_URL}/c/${c!.slug as string}` : "",
  ];
  return lines.filter(Boolean).join("\n");
}

async function perform(deps: Deps, a: AutomationRow, coach: CoachInfo, e: AutoEvent, runId: string): Promise<{ channel: string }> {
  const action = a.action;
  switch (action.type) {
    case "message_student": {
      if (!e.studentId) throw new Error("Pas d'élève pour ce déclencheur");
      const text = renderMessage(action.text, await messageValues(deps, coach, e));
      return { channel: await messageStudent(deps, coach, e.studentId, text, { channel: action.channel, subject: action.subject, dedupeKey: `automation:${runId}` }) };
    }
    case "notify_coach":
    case "weekly_recap": {
      const to = await coachEmail(deps, coach.id);
      if (!to) throw new Error("Email du coach introuvable");
      const text = action.type === "weekly_recap" ? await weeklyRecap(deps, coach.id) : renderMessage(action.text, await messageValues(deps, coach, e));
      await sendEmail(deps, { coachId: coach.id, kind: "coach_alert", to, subject: a.name, text, dedupeKey: `automation:${runId}` });
      return { channel: "email" };
    }
  }
}

async function previewOf(deps: Deps, a: AutomationRow, coach: CoachInfo, e: AutoEvent): Promise<string> {
  if (a.action.type === "weekly_recap") return "Récap de la semaine";
  return renderMessage(a.action.text, await messageValues(deps, coach, e)).slice(0, 1000);
}

const coachOf = async (deps: Deps, coachId: string): Promise<CoachInfo> => {
  const [c] = await deps.sql`select id, display_name, slug, timezone, review_url from coaches where id = ${coachId}`;
  return c as unknown as CoachInfo;
};

export async function runAutomations(deps: Deps, now = new Date(), coachId: string | null = null) {
  const report = { runs: 0, proposed: 0, failed: 0 };
  const scope = coachId ? deps.sql`and coach_id = ${coachId}` : deps.sql``;
  const autos = (await deps.sql`select * from automations where enabled ${scope}`) as unknown as AutomationRow[];
  const coaches = new Map<string, CoachInfo>();
  for (const a of autos) {
    const coach = coaches.get(a.coachId) ?? (await coachOf(deps, a.coachId));
    coaches.set(a.coachId, coach);
    let events: AutoEvent[];
    try {
      events = await eventsFor(deps, a, coach, now);
    } catch (err) {
      console.error("[automations] trigger failed", a.id, err);
      continue;
    }
    for (const e of events) {
      const pass = evaluateConditions(a.conditions, e.ctx);
      const preview = pass ? await previewOf(deps, a, coach, e) : "";
      const status = !pass ? "skipped" : a.requireApproval ? "proposed" : "done";
      const [run] = await deps.sql`
        insert into automation_runs (automation_id, coach_id, dedupe_key, student_id, lesson_id, status, preview)
        values (${a.id}, ${a.coachId}, ${e.key}, ${e.studentId ?? null}, ${e.lessonId ?? null}, ${status}, ${preview})
        on conflict (dedupe_key) do nothing returning id`;
      if (!run || status === "skipped") continue;
      report.runs++;
      if (status === "proposed") {
        report.proposed++;
        continue;
      }
      try {
        const { channel } = await perform(deps, a, coach, e, run.id as string);
        await deps.sql`update automation_runs set channel = ${channel} where id = ${run.id as string}`;
      } catch (err) {
        report.failed++;
        await deps.sql`update automation_runs set status = 'failed', error = ${String(err instanceof Error ? err.message : err).slice(0, 500)} where id = ${run.id as string}`;
      }
    }
  }
  return report;
}

/** The coach approves a proposed run: it runs once (double click → 409). */
export async function approveRun(deps: Deps, coachId: string, runId: string, text?: string) {
  const [run] = await deps.sql`
    update automation_runs set status = 'done', decided_at = now(), preview = coalesce(${text ?? null}, preview)
    where id = ${runId} and coach_id = ${coachId} and status = 'proposed' returning *`;
  if (!run) throw new HTTPException(409, { message: "Déjà traité" });
  const [a] = (await deps.sql`select * from automations where id = ${run.automationId as string}`) as unknown as AutomationRow[];
  const coach = await coachOf(deps, coachId);
  try {
    let channel = "email";
    if (a!.action.type === "message_student" && run.studentId) {
      channel = await messageStudent(deps, coach, run.studentId as string, run.preview as string, { channel: a!.action.channel, subject: a!.action.subject, dedupeKey: `automation:${runId}` });
    } else {
      const to = await coachEmail(deps, coachId);
      if (to) await sendEmail(deps, { coachId, kind: "coach_alert", to, subject: a!.name, text: a!.action.type === "weekly_recap" ? await weeklyRecap(deps, coachId) : (run.preview as string), dedupeKey: `automation:${runId}` });
    }
    const [done] = await deps.sql`update automation_runs set channel = ${channel} where id = ${runId} returning *`;
    return done!;
  } catch (err) {
    const [failed] = await deps.sql`update automation_runs set status = 'failed', error = ${String(err instanceof Error ? err.message : err).slice(0, 500)} where id = ${runId} returning *`;
    return failed!;
  }
}
