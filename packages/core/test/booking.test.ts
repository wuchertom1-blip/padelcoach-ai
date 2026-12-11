import { describe, expect, it } from "vitest";
import { cancellationTerms, joinableLessons, platformFee, publicBookingSchema, resolvePaymentMode } from "../src/index.js";

describe("payment rule per center", () => {
  it("follows the center rule", () => {
    expect(resolvePaymentMode("in_app", "on_site", true)).toBe("in_app");
    expect(resolvePaymentMode("on_site", "in_app", true)).toBe("on_site");
  });
  it("lets the student choose when allowed (on site by default)", () => {
    expect(resolvePaymentMode("student_choice", "in_app", true)).toBe("in_app");
    expect(resolvePaymentMode("student_choice", undefined, true)).toBe("on_site");
  });
  it("falls back to on site when the coach has no online payments", () => {
    expect(resolvePaymentMode("in_app", null, false)).toBe("on_site");
  });
});

describe("cancellation policy", () => {
  it("is free until the deadline, due after", () => {
    expect(cancellationTerms("2027-01-05T18:00:00Z", "2027-01-04T18:00:00Z", 24)).toEqual({ free: true, deadline: "2027-01-04T18:00:00.000Z" });
    expect(cancellationTerms("2027-01-05T18:00:00Z", "2027-01-04T18:00:01Z", 24).free).toBe(false);
    expect(cancellationTerms("2027-01-05T18:00:00Z", "2027-01-05T17:59:00Z", 0).free).toBe(true);
  });
});

describe("joinable group lessons", () => {
  const base = { centerId: "A", sessionTypeId: "group", status: "scheduled" as const, endsAt: "2027-01-05T19:30:00Z" };
  const lessons = [
    { ...base, id: "full", startsAt: "2027-01-05T18:00:00Z", bookedCount: 4 },
    { ...base, id: "open", startsAt: "2027-01-06T18:00:00Z", bookedCount: 2 },
    { ...base, id: "soon", startsAt: "2027-01-04T10:30:00Z", bookedCount: 1 },
    { ...base, id: "cancelled", status: "cancelled" as const, startsAt: "2027-01-07T18:00:00Z", bookedCount: 0 },
    { ...base, id: "other", sessionTypeId: "solo", startsAt: "2027-01-07T18:00:00Z", bookedCount: 0 },
  ];
  it("returns lessons with seats left, after minimum notice", () => {
    const r = joinableLessons(lessons, { id: "group", maxStudents: 4 }, { from: "2027-01-01T00:00:00Z", to: "2027-02-01T00:00:00Z", now: "2027-01-04T10:00:00Z", minNoticeMinutes: 120 });
    expect(r.map((x) => [x.lessonId, x.seatsLeft])).toEqual([["open", 2]]);
  });
  it("never applies to individual sessions", () => {
    expect(joinableLessons(lessons, { id: "group", maxStudents: 1 }, { from: "2027-01-01T00:00:00Z", to: "2027-02-01T00:00:00Z" })).toEqual([]);
  });
});

describe("platform fee and booking input", () => {
  it("computes basis points", () => {
    expect(platformFee(4500, 0)).toBe(0);
    expect(platformFee(4500, 250)).toBe(113);
  });
  it("requires consent and a valid contact", () => {
    const ok = publicBookingSchema.safeParse({
      sessionTypeId: "11111111-1111-4111-8111-111111111111",
      centerId: "11111111-1111-4111-8111-111111111111",
      startsAt: "2027-01-05T18:00:00+01:00",
      student: { firstName: "Léa", lastName: "Martin", email: " Lea@Mail.FR ", phone: "+33 6 12 34 56 78" },
      consent: true,
    });
    expect(ok.success && ok.data.student.email).toBe("lea@mail.fr");
    const noConsent = publicBookingSchema.safeParse({ ...(ok.success ? ok.data : {}), consent: false });
    expect(noConsent.success).toBe(false);
  });
});
