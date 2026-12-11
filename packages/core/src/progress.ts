import { DateTime } from "luxon";
import { type Interval, MINUTE, fromIso, intersect, merge } from "./interval.js";

/** One booking of a student, as the stats need it. */
export interface StatBooking {
  startsAt: string;
  status: "pending_payment" | "booked" | "cancelled" | "attended" | "no_show";
  paymentStatus: "pending" | "paid" | "refunded" | "waived";
  priceCents: number;
  cancelledBy?: string | null;
  lateCancel?: boolean;
}

export interface StudentStats {
  lessonsDone: number;
  upcoming: number;
  noShows: number;
  studentCancellations: number;
  /** Student cancellations + no-shows, over everything the student booked in the past. 0–1. */
  cancellationRate: number;
  firstLessonAt: string | null;
  lastLessonAt: string | null;
  /** Days since the first lesson. */
  seniorityDays: number;
  /** Average lessons per month since the first lesson (at least one month). */
  lessonsPerMonth: number;
  paidCents: number;
  dueCents: number;
  /** Last 12 months, oldest first, in the coach's time zone. */
  perMonth: { month: string; count: number }[];
}

/** Statistics for the student card. A past lesson still "booked" counts as done (the coach did not mark it). */
export function studentStats(bookings: readonly StatBooking[], now: string, zone = "Europe/Paris"): StudentStats {
  const nowMs = Date.parse(now);
  const past = bookings.filter((b) => Date.parse(b.startsAt) <= nowMs);
  const done = past.filter((b) => b.status === "attended" || b.status === "booked");
  const noShows = past.filter((b) => b.status === "no_show").length;
  const studentCancellations = bookings.filter((b) => b.status === "cancelled" && b.cancelledBy === "student").length;
  const pastDenominator = done.length + noShows + studentCancellations;
  const sorted = done.map((b) => b.startsAt).sort();
  const first = sorted[0] ?? null;
  const last = sorted.at(-1) ?? null;
  const seniorityDays = first ? Math.floor((nowMs - Date.parse(first)) / 86_400_000) : 0;
  const months = Math.max(1, seniorityDays / 30.44);

  const current = DateTime.fromMillis(nowMs, { zone }).startOf("month");
  const perMonth = Array.from({ length: 12 }, (_, i) => ({ month: current.minus({ months: 11 - i }).toFormat("yyyy-MM"), count: 0 }));
  const index = new Map(perMonth.map((m, i) => [m.month, i]));
  for (const b of done) {
    const k = DateTime.fromISO(b.startsAt, { zone }).toFormat("yyyy-MM");
    const i = index.get(k);
    if (i !== undefined) perMonth[i]!.count++;
  }

  const owed = (b: StatBooking) =>
    b.paymentStatus === "pending" && ((b.status !== "cancelled" && Date.parse(b.startsAt) <= nowMs && b.status !== "pending_payment") || (b.status === "cancelled" && b.lateCancel));
  return {
    lessonsDone: done.length,
    upcoming: bookings.filter((b) => Date.parse(b.startsAt) > nowMs && (b.status === "booked" || b.status === "pending_payment")).length,
    noShows,
    studentCancellations,
    cancellationRate: pastDenominator ? (studentCancellations + noShows) / pastDenominator : 0,
    firstLessonAt: first,
    lastLessonAt: last,
    seniorityDays,
    lessonsPerMonth: first ? Math.round((done.length / months) * 10) / 10 : 0,
    paidCents: bookings.filter((b) => b.paymentStatus === "paid").reduce((s, b) => s + b.priceCents, 0),
    dueCents: bookings.filter(owed).reduce((s, b) => s + b.priceCents, 0),
    perMonth,
  };
}

export interface Rating {
  categoryId: string;
  rating: number;
  /** Lesson start. */
  at: string;
}

export interface CategoryProgress {
  categoryId: string;
  /** Mean of the last 3 ratings (what the radar shows). */
  current: number;
  /** Mean of the first 3 ratings. */
  start: number;
  count: number;
  lastAt: string;
  /** Monthly mean, oldest first. */
  timeline: { month: string; average: number }[];
}

const mean = (xs: number[]) => Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10;

/** Per-category progression from lesson ratings (1–5). Categories never rated are left out. */
export function categoryProgress(ratings: readonly Rating[], zone = "Europe/Paris"): CategoryProgress[] {
  const byCat = new Map<string, Rating[]>();
  for (const r of ratings) {
    const list = byCat.get(r.categoryId) ?? [];
    list.push(r);
    byCat.set(r.categoryId, list);
  }
  return [...byCat.entries()]
    .map(([categoryId, list]) => {
      const sorted = [...list].sort((a, b) => a.at.localeCompare(b.at));
      const months = new Map<string, number[]>();
      for (const r of sorted) {
        const k = DateTime.fromISO(r.at, { zone }).toFormat("yyyy-MM");
        months.set(k, [...(months.get(k) ?? []), r.rating]);
      }
      return {
        categoryId,
        current: mean(sorted.slice(-3).map((r) => r.rating)),
        start: mean(sorted.slice(0, 3).map((r) => r.rating)),
        count: sorted.length,
        lastAt: sorted.at(-1)!.at,
        timeline: [...months.entries()].map(([month, xs]) => ({ month, average: mean(xs) })),
      };
    })
    .sort((a, b) => b.count - a.count);
}

/**
 * Share of the coach's available time that is taken by lessons (0–1).
 * Lessons outside availability (added by hand) do not count, so the rate never exceeds 1.
 */
export function fillRate(
  windows: readonly { startsAt: string; endsAt: string }[],
  lessons: readonly { startsAt: string; endsAt: string; status: string }[],
): { availableMinutes: number; bookedMinutes: number; rate: number } {
  const avail = merge(windows.map((w) => fromIso(w.startsAt, w.endsAt)));
  const busy = merge(lessons.filter((l) => l.status !== "cancelled").map((l) => fromIso(l.startsAt, l.endsAt)));
  const minutes = (xs: Interval[]) => xs.reduce((s, i) => s + (i.end - i.start), 0) / MINUTE;
  const availableMinutes = minutes(avail);
  const bookedMinutes = minutes(intersect(avail, busy));
  return { availableMinutes, bookedMinutes, rate: availableMinutes ? Math.round((bookedMinutes / availableMinutes) * 1000) / 1000 : 0 };
}
