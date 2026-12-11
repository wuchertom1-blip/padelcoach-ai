import { runAutomations } from "./automations.js";
import { processCourts } from "./courts.js";
import type { Deps } from "../context.js";
import { asSystem, iso } from "../db.js";
import { HOLD_GRACE_MINUTES, bookingToken, cancelBooking, cancelLesson, loadBooking } from "./booking.js";
import { runBroadcastRules } from "./broadcasts.js";
import { compose, formatWhen, manageUrl, sendEmail } from "./notify.js";
import { sendTemplate } from "./whatsapp.js";

export interface JobsReport {
  holdsExpired: number;
  lessonsConfirmed: number;
  lessonsCancelled: number;
  reminders: number;
  waitlistExpired: number;
  whatsappReminders: number;
  broadcasts: number;
  historyPurged: number;
  courtsRequested: number;
  courtAlerts: number;
  automations: number;
}

const HOUR = 3_600_000;

/**
 * Periodic work. Safe to run as often as wanted and from several instances at once:
 * every step is idempotent (row locks, status checks, outbound_messages.dedupe_key).
 */
export async function runJobs(deps: Deps, now = new Date()): Promise<JobsReport> {
  const report: JobsReport = {
    holdsExpired: 0,
    lessonsConfirmed: 0,
    lessonsCancelled: 0,
    reminders: 0,
    waitlistExpired: 0,
    whatsappReminders: 0,
    broadcasts: 0,
    historyPurged: 0,
    courtsRequested: 0,
    courtAlerts: 0,
    automations: 0,
  };

  // 1. Online payment not completed in time: free the seat.
  const holds = await deps.sql`
    select id from bookings
    where status = 'pending_payment' and hold_expires_at < ${new Date(now.getTime() - HOLD_GRACE_MINUTES * 60_000).toISOString()}`;
  for (const h of holds) {
    const r = await cancelBooking(deps, h.id as string, "system", now);
    if (!r.alreadyCancelled) report.holdsExpired++;
  }

  // 2. Group lessons: at the session's confirmation deadline, confirm if enough students, otherwise cancel.
  const groups = await deps.sql`
    select l.id, l.coach_id, st.min_students,
           (select count(*)::int from bookings b where b.lesson_id = l.id and b.status = 'booked') as booked
    from lessons l join session_types st on st.id = l.session_type_id
    where l.status = 'scheduled' and st.max_students > 1 and st.min_students > 1
      and l.starts_at > ${now.toISOString()}
      and l.starts_at <= ${now.toISOString()}::timestamptz + make_interval(hours => st.confirm_hours_before)`;
  for (const g of groups) {
    if ((g.booked as number) >= (g.minStudents as number)) {
      const [done] = await deps.sql`update lessons set status = 'confirmed' where id = ${g.id as string} and status = 'scheduled' returning id`;
      if (!done) continue;
      report.lessonsConfirmed++;
      const bookings = await deps.sql`select id from bookings where lesson_id = ${g.id as string} and status = 'booked'`;
      for (const b of bookings) {
        const d = await asSystem(deps.sql, (tx) => loadBooking(tx, b.id as string));
        if (!d?.email) continue;
        const m = compose("lesson_confirmed", d, { firstName: d.firstName, manageUrl: manageUrl(deps, bookingToken(deps, d.bookingId)) });
        await sendEmail(deps, { coachId: d.coachId, kind: "lesson_confirmed", to: d.email, ...m, dedupeKey: `confirmed:${d.bookingId}:${d.startsAt}` });
      }
    } else {
      await cancelLesson(deps, g.coachId as string, g.id as string, "system", "pas assez d'inscrits");
      report.lessonsCancelled++;
    }
  }

  // 3. Reminders 24 h and 2 h before (email, and WhatsApp template when the student agreed).
  const r3 = await sendReminders(deps, now);
  report.reminders = r3.emails;
  report.whatsappReminders = r3.whatsapp;

  // 4. Waitlist entries for past days.
  const expired = await deps.sql`
    update waitlist_entries set status = 'expired'
    where status in ('waiting', 'notified') and day < (${now.toISOString()}::timestamptz at time zone 'Europe/Paris')::date
    returning id`;
  report.waitlistExpired = expired.length;

  // 5. Recurring announcements (WhatsApp groups, Instagram).
  const b = await runBroadcastRules(deps, now);
  report.broadcasts = b.created;

  // 6. GDPR: raw WhatsApp history is deleted after the coach's retention delay (pairs and profile stay).
  const purged = await deps.sql`
    delete from history_messages h using coaches c
    where c.id = h.coach_id and h.created_at < ${now.toISOString()}::timestamptz - make_interval(days => c.history_retention_days)
    returning h.id`;
  report.historyPurged = purged.length;

  // 7. Courts: nothing to do (club provided), ask the club, or alert the coach before the lesson.
  const courts = await processCourts(deps, now);
  report.courtsRequested = courts.requested;
  report.courtAlerts = courts.alerts;

  // 8. The coach's automations (post-lesson message, relaunches, reviews, weekly recap…).
  report.automations = (await runAutomations(deps, now)).runs;
  return report;
}

/** In-process scheduler for a single API instance (JOBS_INTERVAL_SECONDS). Use an external cron when scaling out. */
export function startJobLoop(deps: Deps, seconds: number): () => void {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const r = await runJobs(deps);
      if (Object.values(r).some((n) => n > 0)) console.log("[jobs]", r);
    } catch (err) {
      console.error("[jobs] failed", err);
    } finally {
      running = false;
    }
  }, seconds * 1000);
  return () => clearInterval(timer);
}

/** Reminders 24 h and 2 h before. Not right after booking (the confirmation was just sent). */
export async function sendReminders(deps: Deps, now = new Date(), coachId: string | null = null): Promise<{ emails: number; whatsapp: number }> {
  const report = { emails: 0, whatsapp: 0 };
  const due = await deps.sql`
    select b.id, l.starts_at, b.created_at
    from bookings b join lessons l on l.id = b.lesson_id join coaches c on c.id = b.coach_id
    where c.reminders_enabled and b.status = 'booked' and l.status in ('scheduled', 'confirmed')
      and l.starts_at > ${now.toISOString()} and l.starts_at <= ${new Date(now.getTime() + 24 * HOUR).toISOString()}
      and (${coachId}::uuid is null or b.coach_id = ${coachId}::uuid)`;
  for (const r of due) {
    const startsAt = iso(r.startsAt);
    const left = Date.parse(startsAt) - now.getTime();
    const age = now.getTime() - (r.createdAt as Date).getTime();
    const kind = left <= 2 * HOUR ? "reminder_2h" : "reminder_24h";
    if (kind === "reminder_24h" && age < HOUR) continue;
    if (kind === "reminder_2h" && age < HOUR / 2) continue;
    const d = await asSystem(deps.sql, (tx) => loadBooking(tx, r.id as string));
    if (!d) continue;
    if (d.email) {
      const m = compose(kind, d, { firstName: d.firstName, manageUrl: manageUrl(deps, bookingToken(deps, d.bookingId)) });
      if (await sendEmail(deps, { coachId: d.coachId, kind, to: d.email, ...m, dedupeKey: `${kind}:${d.bookingId}:${startsAt}` })) report.emails++;
    }
    // WhatsApp reminder (approved template) when the student agreed to WhatsApp messages.
    const [wa] = await deps.sql`
      select s.phone from students s join coach_students cs on cs.student_id = s.id and cs.coach_id = ${d.coachId}
      where s.id = ${d.studentId} and cs.whatsapp_consent_at is not null and s.phone is not null`;
    if (wa) {
      const sent = await sendTemplate(
        deps,
        d.coachId,
        wa.phone as string,
        { name: "rappel_cours", params: [d.sessionName, formatWhen(startsAt, d.timezone), d.centerName] },
        `wa_${kind}:${d.bookingId}:${startsAt}`,
      );
      if (sent) report.whatsapp++;
    }
  }

  return report;
}
