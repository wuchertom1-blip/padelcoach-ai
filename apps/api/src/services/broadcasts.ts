import { formatSlotsAnnouncement } from "@padelcoach/core";
import { HTTPException } from "hono/http-exception";
import { DateTime } from "luxon";
import type { Deps } from "../context.js";
import { asSystem } from "../db.js";
import { findOpenings } from "./openings.js";
import { accountOf, alertCoach, styleOf } from "./whatsapp.js";

/**
 * Recurring announcements of free slots ("every Sunday at 18:00 in group X").
 * A rule creates one broadcast per occurrence (unique rule_id + occurrence): proposed for the
 * coach's approval, or sent at once. Phase 6 adds Instagram channels through publishers.
 */

export interface BroadcastRow {
  id: string;
  coachId: string;
  ruleId: string | null;
  channel: string;
  target: string;
  text: string;
  mediaUrl: string | null;
  status: string;
}

export type Publisher = (deps: Deps, b: BroadcastRow) => Promise<{ providerId: string | null; mediaUrl?: string | null }>;
const publishers = new Map<string, Publisher>();
export function registerPublisher(channel: string, p: Publisher) {
  publishers.set(channel, p);
}

/** Text for the next `horizonDays` days (or until the end of the current week for a follow-up). */
export async function announcementText(
  deps: Deps,
  coachId: string,
  opts: { horizonDays: number; centerId?: string | null; sessionTypeId?: string | null; followup?: boolean; now?: Date },
): Promise<{ text: string | null; count: number; slots: { startsAt: string; centerName: string }[] }> {
  const now = opts.now ?? new Date();
  const [coach] = await deps.sql`select timezone, slug from coaches where id = ${coachId}`;
  const zone = coach!.timezone as string;
  const local = DateTime.fromJSDate(now).setZone(zone);
  // Sunday evening → next Monday..Sunday; follow-up → rest of the current period.
  const start = opts.followup ? local : local.weekday === 7 && local.hour >= 12 ? local.plus({ days: 1 }).startOf("day") : local;
  const end = start.plus({ days: opts.followup ? Math.max(1, 8 - start.weekday) : opts.horizonDays }).startOf("day");
  const openings = await asSystem(deps.sql, (tx) =>
    findOpenings(tx, coachId, { from: start.toUTC().toISO()!, to: end.toUTC().toISO()!, now: now.toISOString() }, { centerId: opts.centerId, sessionTypeId: opts.sessionTypeId }),
  );
  const slots = openings.map((o) => ({ startsAt: o.startsAt, centerName: o.centerName }));
  const style = await styleOf(deps, coachId);
  const text = formatSlotsAnnouncement(slots, {
    zone,
    bookingUrl: `${deps.env.APP_PUBLIC_URL}/c/${coach!.slug as string}`,
    title: opts.followup ? "Il reste des places cette semaine" : "Mes créneaux libres de la semaine",
    style,
  });
  return { text, count: slots.length, slots };
}

const ruleTarget = async (deps: Deps, rule: Record<string, unknown>): Promise<string> => {
  if (rule.channel !== "whatsapp_group") return String(rule.channel);
  const [g] = await deps.sql`select group_id from wa_groups where id = ${rule.waGroupId as string}`;
  return (g?.groupId as string | undefined) ?? "";
};

/** Called by the job runner. Occurrences are only created in the 3 hours after the rule's time. */
export async function runBroadcastRules(deps: Deps, now = new Date()): Promise<{ created: number; sent: number; skipped: number }> {
  const report = { created: 0, sent: 0, skipped: 0 };
  const rules = await deps.sql`
    select r.*, c.timezone from broadcast_rules r join coaches c on c.id = r.coach_id where r.enabled`;
  for (const rule of rules) {
    const local = DateTime.fromJSDate(now).setZone(rule.timezone as string);
    const [hh, mm] = String(rule.time).split(":").map(Number);
    const at = local.set({ hour: hh, minute: mm, second: 0, millisecond: 0 });
    const due = local >= at && local < at.plus({ hours: 3 });
    const kinds: { followup: boolean; occurrence: string }[] = [];
    if (due && local.weekday === rule.weekday) kinds.push({ followup: false, occurrence: local.toISODate()! });
    if (due && rule.followupWeekday && local.weekday === rule.followupWeekday) kinds.push({ followup: true, occurrence: `${local.toISODate()}:relance` });
    for (const k of kinds) {
      const { text } = await announcementText(deps, rule.coachId as string, {
        horizonDays: rule.horizonDays as number,
        centerId: rule.centerId as string | null,
        sessionTypeId: rule.sessionTypeId as string | null,
        followup: k.followup,
        now,
      });
      // A follow-up is only worth it if something is left; an empty main post obeys skip_if_empty.
      const skip = !text && (k.followup || rule.skipIfEmpty);
      const status = skip ? "skipped" : "proposed";
      const [b] = await deps.sql`
        insert into broadcasts (coach_id, rule_id, channel, target, occurrence, text, status)
        values (${rule.coachId as string}, ${rule.id as string}, ${rule.channel as string}, ${await ruleTarget(deps, rule)}, ${k.occurrence},
                ${text ?? "Plus aucun créneau libre cette semaine, merci à tous 🙏"}, ${status})
        on conflict (rule_id, occurrence) do nothing returning id`;
      if (!b) continue;
      report.created++;
      if (skip) {
        report.skipped++;
        continue;
      }
      if (rule.requireApproval) {
        await alertCoach(
          deps,
          rule.coachId as string,
          "Annonce prête à valider",
          `${text}\n\nValide-la dans l'app (WhatsApp → Annonces).`,
          `broadcast_proposed:${b.id as string}`,
        );
      } else {
        const r = await sendBroadcast(deps, rule.coachId as string, b.id as string);
        if (r.status === "sent") report.sent++;
      }
    }
  }
  return report;
}

export async function sendBroadcast(deps: Deps, coachId: string, broadcastId: string, text?: string): Promise<BroadcastRow> {
  // Claim it: a double click or two instances never send twice.
  const [b] = await deps.sql`
    update broadcasts set status = 'sent', sent_at = now(), text = coalesce(${text ?? null}, text)
    where id = ${broadcastId} and coach_id = ${coachId} and status = 'proposed'
    returning *`;
  if (!b) throw new HTTPException(409, { message: "Cette annonce a déjà été traitée" });
  const row = b as unknown as BroadcastRow;
  try {
    let providerId: string | null = null;
    let mediaUrl: string | null | undefined;
    if (row.channel === "whatsapp_group") {
      const account = await accountOf(deps, coachId);
      if (!account) throw new Error("WhatsApp n'est pas connecté");
      providerId = (await deps.messaging.send({ phoneNumberId: account.phoneNumberId, accessToken: account.accessToken, to: row.target, group: true }, { type: "text", text: row.text })).id;
    } else {
      const publish = publishers.get(row.channel);
      if (!publish) throw new Error(`Canal non disponible : ${row.channel}`);
      ({ providerId, mediaUrl } = await publish(deps, row));
    }
    const [done] = await deps.sql`
      update broadcasts set provider_id = ${providerId}, media_url = coalesce(${mediaUrl ?? null}, media_url) where id = ${broadcastId} returning *`;
    return done as unknown as BroadcastRow;
  } catch (err) {
    const [failed] = await deps.sql`
      update broadcasts set status = 'failed', error = ${String(err instanceof Error ? err.message : err).slice(0, 500)} where id = ${broadcastId} returning *`;
    return failed as unknown as BroadcastRow;
  }
}
