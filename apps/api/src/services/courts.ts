import { playtomicLink } from "@padelcoach/integrations";
import type { Deps } from "../context.js";
import { sign, verifySigned } from "../crypto.js";
import { coachEmail } from "./booking.js";
import { compose, formatWhen, sendEmail } from "./notify.js";
import { accountOf, sendTemplate } from "./whatsapp.js";

/**
 * Courts for upcoming lessons, by the center's court_mode:
 *  - club_provided → nothing to book (court_status not_needed);
 *  - notify_club → the club gets an email (and a WhatsApp template when connected) with a signed
 *    one-click "court booked" link → requested, then booked when the club confirms;
 *  - playtomic_assist / api → stays "to book" in the coach's tasks with a Playtomic button.
 * In every mode the coach is alerted once, court_alert_hours before a lesson whose court is not booked.
 */

const DAY = 86_400_000;
const CONFIRM_VALIDITY_DAYS = 21;

export function courtConfirmToken(deps: Deps, lessonId: string, now = Date.now()): string {
  return sign(`court:${lessonId}:${now + CONFIRM_VALIDITY_DAYS * DAY}`, deps.env.TOKEN_ENCRYPTION_KEY);
}

export function readCourtToken(deps: Deps, token: string): string | null {
  const v = verifySigned(token, deps.env.TOKEN_ENCRYPTION_KEY);
  const m = v ? /^court:([0-9a-f-]{36}):(\d+)$/.exec(v) : null;
  if (!m || Number(m[2]) < Date.now()) return null;
  return m[1]!;
}

export const courtConfirmUrl = (deps: Deps, lessonId: string) =>
  new URL(`/public/court/${encodeURIComponent(courtConfirmToken(deps, lessonId))}`, deps.env.API_PUBLIC_URL).toString();

export interface CourtsReport {
  notNeeded: number;
  requested: number;
  alerts: number;
}

export async function processCourts(deps: Deps, now = new Date(), coachId: string | null = null): Promise<CourtsReport> {
  const report: CourtsReport = { notNeeded: 0, requested: 0, alerts: 0 };
  const scope = coachId ? deps.sql`and l.coach_id = ${coachId}` : deps.sql``;
  const lessons = await deps.sql`
    select l.id, l.coach_id, l.starts_at, l.ends_at, l.court_status, l.court_requested_at, l.court_alerted_at,
           ce.name as center_name, ce.address as center_address, ce.court_mode, ce.contact_email, ce.contact_whatsapp,
           ce.playtomic_url, ce.court_alert_hours, ce.timezone, st.name as session_name, co.display_name as coach_name,
           (select count(*)::int from bookings b where b.lesson_id = l.id and b.status in ('booked', 'pending_payment')) as players
    from lessons l
    join centers ce on ce.id = l.center_id
    join session_types st on st.id = l.session_type_id
    join coaches co on co.id = l.coach_id
    where l.status in ('scheduled', 'confirmed') and l.court_status in ('to_book', 'requested')
      and l.starts_at > ${now.toISOString()} and l.starts_at < ${new Date(now.getTime() + 14 * DAY).toISOString()} ${scope}`;
  for (const l of lessons) {
    const id = l.id as string;
    const startsAt = new Date(l.startsAt as string).toISOString();
    if ((l.players as number) === 0) continue;
    if (l.courtMode === "club_provided") {
      await deps.sql`update lessons set court_status = 'not_needed' where id = ${id} and court_status = 'to_book'`;
      report.notNeeded++;
      continue;
    }
    if (l.courtMode === "notify_club" && l.courtStatus === "to_book" && !l.courtRequestedAt && (l.contactEmail || l.contactWhatsapp)) {
      const [claimed] = await deps.sql`
        update lessons set court_status = 'requested', court_requested_at = ${now.toISOString()}
        where id = ${id} and court_status = 'to_book' and court_requested_at is null returning id`;
      if (claimed) {
        const url = courtConfirmUrl(deps, id);
        const info = {
          coachName: l.coachName as string,
          sessionName: l.sessionName as string,
          centerName: l.centerName as string,
          centerAddress: l.centerAddress as string,
          startsAt,
          endsAt: new Date(l.endsAt as string).toISOString(),
          timezone: l.timezone as string,
          priceCents: 0,
        };
        const players = `${l.players as number} joueur${(l.players as number) > 1 ? "s" : ""} + coach`;
        if (l.contactEmail) {
          const m = compose("court_request", info, { manageUrl: url, reason: players });
          await sendEmail(deps, { coachId: l.coachId as string, kind: "court_request", to: l.contactEmail as string, ...m, dedupeKey: `court_request:${id}:${startsAt}` });
        }
        if (l.contactWhatsapp && (await accountOf(deps, l.coachId as string))) {
          await sendTemplate(deps, l.coachId as string, l.contactWhatsapp as string, {
            name: "demande_terrain",
            params: [l.coachName as string, formatWhen(startsAt, l.timezone as string), url],
          }, `wa:court_request:${id}:${startsAt}`);
        }
        report.requested++;
      }
    }
    // Alert the coach once, court_alert_hours before, if the court is still not booked.
    const alertAt = new Date(startsAt).getTime() - (l.courtAlertHours as number) * 3_600_000;
    if (!l.courtAlertedAt && now.getTime() >= alertAt) {
      const [claimed] = await deps.sql`update lessons set court_alerted_at = ${now.toISOString()} where id = ${id} and court_alerted_at is null returning id`;
      if (!claimed) continue;
      const when = formatWhen(startsAt, l.timezone as string);
      const how =
        l.courtMode === "notify_club"
          ? "Le club a été prévenu mais n'a pas encore confirmé. Appelle-le ou réserve toi-même."
          : `Réserve-le sur Playtomic : ${playtomicLink({ name: l.centerName as string, playtomicUrl: l.playtomicUrl as string | null })}`;
      const to = await coachEmail(deps, l.coachId as string);
      if (to) {
        await sendEmail(deps, {
          coachId: l.coachId as string,
          kind: "coach_alert",
          to,
          subject: `Terrain pas encore réservé : ${when}`,
          text: `Le terrain de ton cours ${when} à ${l.centerName as string} n'est pas confirmé.\n${how}\n\nQuand c'est fait, marque-le « réservé » dans l'app.`,
          dedupeKey: `court_alert:${id}:${startsAt}`,
        });
      }
      report.alerts++;
    }
  }
  return report;
}

/** The club confirms through the signed link. Returns the lesson summary for the page. */
export async function confirmCourt(deps: Deps, lessonId: string, reference: string | null) {
  const [l] = await deps.sql`
    update lessons set court_status = 'booked', court_reference = coalesce(${reference}, court_reference)
    where id = ${lessonId} and status in ('scheduled', 'confirmed') and court_status in ('to_book', 'requested', 'booked')
    returning id, coach_id`;
  return l ?? null;
}

export async function courtLessonSummary(deps: Deps, lessonId: string) {
  const [l] = await deps.sql`
    select l.starts_at, l.status, l.court_status, ce.name as center_name, ce.timezone, co.display_name as coach_name
    from lessons l join centers ce on ce.id = l.center_id join coaches co on co.id = l.coach_id where l.id = ${lessonId}`;
  if (!l) return null;
  return {
    when: formatWhen(new Date(l.startsAt as string).toISOString(), l.timezone as string),
    centerName: l.centerName as string,
    coachName: l.coachName as string,
    courtStatus: l.courtStatus as string,
    cancelled: l.status === "cancelled",
  };
}
