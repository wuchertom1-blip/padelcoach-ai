import { expandAvailability } from "./availability.js";
import { type Interval, MINUTE, fromIso, overlaps, subtract } from "./interval.js";
import type {
  AvailabilityException,
  AvailabilityRule,
  BusyInterval,
  CenterRef,
  CourtBlock,
  FreeSlot,
  LessonRef,
  SessionTypeRef,
  TravelTime,
} from "./types.js";

export const DEFAULT_TRAVEL_MINUTES = 30;

export function travelMinutes(
  from: string,
  to: string,
  travelTimes: readonly TravelTime[],
  defaultMinutes = DEFAULT_TRAVEL_MINUTES,
): number {
  if (from === to) return 0;
  const t = travelTimes.find(
    (x) => (x.centerAId === from && x.centerBId === to) || (x.centerAId === to && x.centerBId === from),
  );
  return t ? t.minutes : defaultMinutes;
}

export interface FreeSlotsInput {
  from: string;
  to: string;
  centers: readonly CenterRef[];
  rules: readonly AvailabilityRule[];
  exceptions: readonly AvailabilityException[];
  sessionType: SessionTypeRef;
  /** Coach's lessons (any center). Cancelled lessons are ignored. */
  lessons: readonly LessonRef[];
  /** Personal calendar events (Google…) that block the coach everywhere. */
  externalEvents: readonly BusyInterval[];
  /** Times when a center has no free court. */
  courtBlocks?: readonly CourtBlock[];
  travelTimes?: readonly TravelTime[];
  defaultTravelMinutes?: number;
  /** Start times are aligned on this grid (minutes). Default 15. */
  stepMinutes?: number;
  /** Earliest bookable start = now + minNoticeMinutes. */
  now?: string;
  minNoticeMinutes?: number;
  /** Restrict to one center. */
  centerId?: string;
}

/**
 * Bookable slots = availability − lessons (with travel buffers) − personal events − court blocks.
 * Returns every start time on the step grid where the whole session fits.
 */
export function computeFreeSlots(input: FreeSlotsInput): FreeSlot[] {
  const step = (input.stepMinutes ?? 15) * MINUTE;
  const duration = input.sessionType.durationMinutes * MINUTE;
  if (duration <= 0) return [];
  const earliest = input.now ? Date.parse(input.now) + (input.minNoticeMinutes ?? 0) * MINUTE : -Infinity;

  const windows = expandAvailability({
    rules: input.rules,
    exceptions: input.exceptions,
    centers: input.centers,
    from: input.from,
    to: input.to,
    sessionTypeId: input.sessionType.id,
  });

  const activeLessons = input.lessons.filter((l) => l.status !== "cancelled");
  const personal = input.externalEvents.map((e) => fromIso(e.startsAt, e.endsAt));
  const allowedCenters = input.sessionType.centerIds;
  const out: FreeSlot[] = [];

  for (const [centerId, available] of windows) {
    if (input.centerId && centerId !== input.centerId) continue;
    if (allowedCenters.length > 0 && !allowedCenters.includes(centerId)) continue;

    // A lesson elsewhere blocks this center for the lesson plus travel time on both sides.
    const lessonBlocks: Interval[] = activeLessons.map((l) => {
      const buffer = travelMinutes(l.centerId, centerId, input.travelTimes ?? [], input.defaultTravelMinutes) * MINUTE;
      return { start: Date.parse(l.startsAt) - buffer, end: Date.parse(l.endsAt) + buffer };
    });
    const courts = (input.courtBlocks ?? [])
      .filter((c) => c.centerId === centerId)
      .map((c) => fromIso(c.startsAt, c.endsAt));

    const free = subtract(available, [...lessonBlocks, ...personal, ...courts]);
    for (const w of free) {
      let s = Math.ceil(Math.max(w.start, earliest) / step) * step;
      for (; s + duration <= w.end; s += step) {
        out.push({
          centerId,
          sessionTypeId: input.sessionType.id,
          startsAt: new Date(s).toISOString(),
          endsAt: new Date(s + duration).toISOString(),
        });
      }
    }
  }
  return out.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.centerId.localeCompare(b.centerId));
}

export interface LessonConflict {
  lessonId: string;
  reason: "overlap" | "travel";
}

/**
 * Checks a new lesson against the coach's existing lessons:
 * overlap at any center, or not enough travel time between two centers.
 */
export function findLessonConflicts(
  candidate: { centerId: string; startsAt: string; endsAt: string; id?: string },
  lessons: readonly LessonRef[],
  travelTimes: readonly TravelTime[] = [],
  defaultTravelMinutes = DEFAULT_TRAVEL_MINUTES,
): LessonConflict[] {
  const c = fromIso(candidate.startsAt, candidate.endsAt);
  const out: LessonConflict[] = [];
  for (const l of lessons) {
    if (l.status === "cancelled" || l.id === candidate.id) continue;
    const li = fromIso(l.startsAt, l.endsAt);
    if (overlaps(c, li)) {
      out.push({ lessonId: l.id, reason: "overlap" });
      continue;
    }
    const buffer = travelMinutes(l.centerId, candidate.centerId, travelTimes, defaultTravelMinutes) * MINUTE;
    if (buffer > 0 && overlaps(c, { start: li.start - buffer, end: li.end + buffer })) {
      out.push({ lessonId: l.id, reason: "travel" });
    }
  }
  return out;
}
