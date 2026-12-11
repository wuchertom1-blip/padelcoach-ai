import { MINUTE } from "./interval.js";
import type { PaymentRule } from "./schemas.js";
import type { LessonRef } from "./types.js";

export type PaymentMode = "in_app" | "on_site";

/**
 * Which payment applies to a booking, from the center's rule and (if allowed) the student's choice.
 * in_app needs a connected Stripe account; without one the booking falls back to on_site.
 */
export function resolvePaymentMode(rule: PaymentRule, studentChoice: PaymentMode | null | undefined, onlineAvailable: boolean): PaymentMode {
  const wanted: PaymentMode = rule === "student_choice" ? (studentChoice ?? "on_site") : rule;
  return wanted === "in_app" && !onlineAvailable ? "on_site" : wanted;
}

/** Free cancellation until `freeHours` before the lesson; after that the lesson is due. */
export function cancellationTerms(startsAt: string, now: string, freeHours: number): { free: boolean; deadline: string } {
  const deadline = Date.parse(startsAt) - freeHours * 60 * MINUTE;
  return { free: Date.parse(now) <= deadline, deadline: new Date(deadline).toISOString() };
}

export interface JoinableLesson {
  lessonId: string;
  centerId: string;
  sessionTypeId: string;
  startsAt: string;
  endsAt: string;
  seatsLeft: number;
}

/**
 * Existing group lessons a student can still join: same session type, seats left, not too soon.
 * They are not "free time" for the coach, so computeFreeSlots never returns them.
 */
export function joinableLessons(
  lessons: readonly (LessonRef & { sessionTypeId: string; bookedCount: number })[],
  sessionType: { id: string; maxStudents: number },
  opts: { from: string; to: string; now?: string; minNoticeMinutes?: number; centerId?: string },
): JoinableLesson[] {
  if (sessionType.maxStudents <= 1) return [];
  const earliest = opts.now ? Date.parse(opts.now) + (opts.minNoticeMinutes ?? 0) * MINUTE : -Infinity;
  return lessons
    .filter(
      (l) =>
        l.sessionTypeId === sessionType.id &&
        (l.status === "scheduled" || l.status === "confirmed") &&
        l.bookedCount < sessionType.maxStudents &&
        Date.parse(l.startsAt) >= earliest &&
        l.startsAt >= opts.from &&
        l.startsAt < opts.to &&
        (!opts.centerId || l.centerId === opts.centerId),
    )
    .map((l) => ({
      lessonId: l.id,
      centerId: l.centerId,
      sessionTypeId: l.sessionTypeId,
      startsAt: l.startsAt,
      endsAt: l.endsAt,
      seatsLeft: sessionType.maxStudents - l.bookedCount,
    }))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

/** Platform commission in cents (basis points, rounded half up). */
export function platformFee(amountCents: number, feeBasisPoints: number): number {
  return Math.round((amountCents * feeBasisPoints) / 10_000);
}
