import { computeFreeSlots, joinableLessons } from "@padelcoach/core";
import type { Tx } from "../db.js";
import { loadScheduling } from "../scheduling.js";

export interface Opening {
  centerId: string;
  centerName: string;
  sessionTypeId: string;
  sessionName: string;
  startsAt: string;
  endsAt: string;
  priceCents: number | null;
  /** Set for a seat in an existing group lesson. */
  lessonId?: string;
  seatsLeft?: number;
}

/**
 * What a student may book between two dates: free slots of one session type (the coach's main
 * individual session by default) and seats left in group lessons. Only public information.
 */
export async function findOpenings(
  tx: Tx,
  coachId: string,
  range: { from: string; to: string; now?: string },
  opts: { sessionTypeId?: string | null; centerId?: string | null } = {},
): Promise<Opening[]> {
  const now = range.now ?? new Date().toISOString();
  const [coach] = await tx`select booking_horizon_days from coaches where id = ${coachId}`;
  if (!coach) return [];
  const horizon = new Date(Date.parse(now) + (coach.bookingHorizonDays as number) * 86_400_000).toISOString();
  const from = range.from > now ? range.from : now;
  const to = range.to < horizon ? range.to : horizon;
  if (to <= from) return [];
  const data = await loadScheduling(tx, coachId, from, to);
  const prices = await tx`
    select sp.session_type_id, sp.center_id, sp.price_cents from session_prices sp
    join session_types st on st.id = sp.session_type_id where st.coach_id = ${coachId}`;
  const price = (st: string, ce: string) =>
    (prices.find((p) => p.sessionTypeId === st && p.centerId === ce)?.priceCents as number | undefined) ?? null;
  const centerName = (id: string) => data.centers.find((c) => c.id === id)?.name ?? "";
  const priced = data.sessionTypes.filter((s) => prices.some((p) => p.sessionTypeId === s.id));
  const main =
    priced.find((s) => s.id === opts.sessionTypeId) ??
    [...priced].sort((a, b) => a.maxStudents - b.maxStudents || a.durationMinutes - b.durationMinutes)[0];
  const out: Opening[] = [];
  if (main) {
    const slots = computeFreeSlots({
      from,
      to,
      centers: data.centers,
      rules: data.rules,
      exceptions: data.exceptions,
      sessionType: main,
      lessons: data.lessons,
      externalEvents: data.externalEvents,
      travelTimes: data.travelTimes,
      defaultTravelMinutes: data.coach.defaultTravelMinutes,
      centerId: opts.centerId ?? undefined,
      now,
      minNoticeMinutes: data.coach.minNoticeMinutes,
    });
    for (const s of slots) {
      if (price(main.id, s.centerId) === null) continue;
      out.push({
        centerId: s.centerId,
        centerName: centerName(s.centerId),
        sessionTypeId: main.id,
        sessionName: main.name,
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        priceCents: price(main.id, s.centerId),
      });
    }
  }
  for (const st of priced) {
    if (opts.sessionTypeId && st.id !== opts.sessionTypeId) continue;
    for (const l of joinableLessons(data.lessons, st, { from, to, now, minNoticeMinutes: data.coach.minNoticeMinutes, centerId: opts.centerId ?? undefined })) {
      out.push({
        centerId: l.centerId,
        centerName: centerName(l.centerId),
        sessionTypeId: st.id,
        sessionName: st.name,
        startsAt: l.startsAt,
        endsAt: l.endsAt,
        priceCents: price(st.id, l.centerId),
        lessonId: l.lessonId,
        seatsLeft: l.seatsLeft,
      });
    }
  }
  return out.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}
