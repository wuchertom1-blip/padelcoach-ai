import { describe, expect, it } from "vitest";
import { categoryProgress, fillRate, studentStats } from "../src/progress.js";
import { lessonNoteInputSchema } from "../src/schemas.js";

const NOW = "2027-03-15T12:00:00Z";
const b = (startsAt: string, status: string, extra: Record<string, unknown> = {}) =>
  ({ startsAt, status, paymentStatus: "paid", priceCents: 5000, ...extra }) as never;

describe("studentStats", () => {
  it("counts done lessons, upcoming, cancellations and money", () => {
    const s = studentStats(
      [
        b("2027-01-05T17:00:00Z", "attended"),
        b("2027-02-05T17:00:00Z", "attended"),
        b("2027-03-01T17:00:00Z", "booked", { paymentStatus: "pending" }), // past, not marked: done and due
        b("2027-03-08T17:00:00Z", "no_show", { paymentStatus: "pending" }),
        b("2027-03-10T17:00:00Z", "cancelled", { cancelledBy: "student", lateCancel: true, paymentStatus: "pending" }),
        b("2027-03-12T17:00:00Z", "cancelled", { cancelledBy: "coach", paymentStatus: "refunded" }),
        b("2027-03-20T17:00:00Z", "booked", { paymentStatus: "pending" }),
      ],
      NOW,
    );
    expect(s.lessonsDone).toBe(3);
    expect(s.upcoming).toBe(1);
    expect(s.noShows).toBe(1);
    expect(s.studentCancellations).toBe(1);
    expect(s.cancellationRate).toBeCloseTo(2 / 5);
    expect(s.paidCents).toBe(10000);
    expect(s.dueCents).toBe(15000); // unmarked past lesson + no-show + late cancellation
    expect(s.firstLessonAt).toBe("2027-01-05T17:00:00Z");
    expect(s.seniorityDays).toBe(68);
    expect(s.perMonth.at(-1)).toEqual({ month: "2027-03", count: 1 });
    expect(s.perMonth).toHaveLength(12);
    expect(s.lessonsPerMonth).toBeCloseTo(1.3, 1);
  });

  it("handles a new student", () => {
    const s = studentStats([], NOW);
    expect(s).toMatchObject({ lessonsDone: 0, cancellationRate: 0, firstLessonAt: null, lessonsPerMonth: 0 });
  });

  it("groups months in the coach's time zone", () => {
    // 31 Jan 23:30 UTC = 1 Feb 00:30 in Paris.
    const s = studentStats([b("2027-01-31T23:30:00Z", "attended")], NOW);
    expect(s.perMonth.find((m) => m.month === "2027-02")?.count).toBe(1);
  });
});

describe("categoryProgress", () => {
  it("averages the first and last three ratings, monthly timeline", () => {
    const r = (rating: number, at: string) => ({ categoryId: "volley", rating, at });
    const [p] = categoryProgress([r(2, "2027-01-02T10:00:00Z"), r(2, "2027-01-09T10:00:00Z"), r(3, "2027-01-16T10:00:00Z"), r(4, "2027-02-02T10:00:00Z"), r(4, "2027-02-09T10:00:00Z")]);
    expect(p).toMatchObject({ categoryId: "volley", start: 2.3, current: 3.7, count: 5 });
    expect(p!.timeline).toEqual([
      { month: "2027-01", average: 2.3 },
      { month: "2027-02", average: 4 },
    ]);
  });
});

describe("fillRate", () => {
  it("is booked time inside availability over available time", () => {
    const w = [{ startsAt: "2027-01-05T17:00:00Z", endsAt: "2027-01-05T21:00:00Z" }];
    const r = fillRate(w, [
      { startsAt: "2027-01-05T17:00:00Z", endsAt: "2027-01-05T18:00:00Z", status: "confirmed" },
      { startsAt: "2027-01-05T20:30:00Z", endsAt: "2027-01-05T21:30:00Z", status: "scheduled" }, // half outside
      { startsAt: "2027-01-05T18:00:00Z", endsAt: "2027-01-05T19:00:00Z", status: "cancelled" },
    ]);
    expect(r).toEqual({ availableMinutes: 240, bookedMinutes: 90, rate: 0.375 });
    expect(fillRate([], []).rate).toBe(0);
  });
});

describe("lessonNoteInputSchema", () => {
  it("rejects a rating outside 1–5 and duplicate categories", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    expect(lessonNoteInputSchema.safeParse({ ratings: [{ categoryId: id, rating: 6 }] }).success).toBe(false);
    expect(lessonNoteInputSchema.safeParse({ ratings: [{ categoryId: id, rating: 3 }, { categoryId: id, rating: 4 }] }).success).toBe(false);
    expect(lessonNoteInputSchema.safeParse({ tipUrl: "javascript:alert(1)" }).success).toBe(false);
  });
});

describe("studentPatchSchema", () => {
  it("leaves missing fields undefined (no defaults on update)", async () => {
    const { studentPatchSchema } = await import("../src/schemas.js");
    expect(studentPatchSchema.parse({ level: 4 })).toEqual({ level: 4 });
  });
});
