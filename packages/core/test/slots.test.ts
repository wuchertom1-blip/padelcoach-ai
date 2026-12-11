import { describe, expect, it } from "vitest";
import {
  type AvailabilityRule,
  type CenterRef,
  type LessonRef,
  type SessionTypeRef,
  computeFreeSlots,
  expandAvailability,
  findLessonConflicts,
  merge,
  subtract,
  toWindows,
} from "../src/index.js";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const centers: CenterRef[] = [
  { id: A, timezone: "Europe/Paris" },
  { id: B, timezone: "Europe/Paris" },
];
const oneHour: SessionTypeRef = { id: "st-1h", durationMinutes: 60, centerIds: [] };

function rule(partial: Partial<AvailabilityRule> = {}): AvailabilityRule {
  return {
    id: "r1",
    centerId: A,
    weekdays: [2], // Tuesday
    startTime: "18:00",
    endTime: "21:00",
    validFrom: "2027-01-01",
    validUntil: null,
    intervalWeeks: 1,
    sessionTypeIds: null,
    ...partial,
  };
}

const times = (slots: { startsAt: string }[]) => slots.map((s) => s.startsAt);

describe("interval math", () => {
  it("merges touching intervals", () => {
    expect(merge([{ start: 5, end: 10 }, { start: 0, end: 5 }, { start: 20, end: 30 }])).toEqual([
      { start: 0, end: 10 },
      { start: 20, end: 30 },
    ]);
  });
  it("subtracts holes", () => {
    expect(subtract([{ start: 0, end: 100 }], [{ start: 10, end: 20 }, { start: 90, end: 120 }])).toEqual([
      { start: 0, end: 10 },
      { start: 20, end: 90 },
    ]);
  });
});

describe("expandAvailability", () => {
  it("expands a weekly rule in local time (winter = UTC+1)", () => {
    const w = toWindows(
      expandAvailability({ rules: [rule()], exceptions: [], centers, from: "2027-01-04T00:00:00Z", to: "2027-01-11T00:00:00Z" }),
    );
    expect(w).toEqual([{ centerId: A, startsAt: "2027-01-05T17:00:00.000Z", endsAt: "2027-01-05T20:00:00.000Z" }]);
  });

  it("keeps 18:00 local across the spring DST change", () => {
    // DST in Paris: 2027-03-28. Tuesdays 23 March (UTC+1) and 30 March (UTC+2).
    const w = toWindows(
      expandAvailability({ rules: [rule()], exceptions: [], centers, from: "2027-03-22T00:00:00Z", to: "2027-04-01T00:00:00Z" }),
    );
    expect(w.map((x) => x.startsAt)).toEqual(["2027-03-23T17:00:00.000Z", "2027-03-30T16:00:00.000Z"]);
  });

  it("respects validFrom, validUntil and every-other-week", () => {
    const r = rule({ validFrom: "2027-01-05", validUntil: "2027-02-02", intervalWeeks: 2 });
    const w = toWindows(
      expandAvailability({ rules: [r], exceptions: [], centers, from: "2026-12-01T00:00:00Z", to: "2027-03-01T00:00:00Z" }),
    );
    expect(w.map((x) => x.startsAt.slice(0, 10))).toEqual(["2027-01-05", "2027-01-19", "2027-02-02"]);
  });

  it("removes closed exceptions and adds extra ones", () => {
    const w = toWindows(
      expandAvailability({
        rules: [rule({ weekdays: [2, 4] })],
        exceptions: [
          { id: "x1", kind: "closed", centerId: null, startsAt: "2027-01-05T00:00:00+01:00", endsAt: "2027-01-06T00:00:00+01:00" },
          { id: "x2", kind: "extra", centerId: B, startsAt: "2027-01-09T09:00:00+01:00", endsAt: "2027-01-09T12:00:00+01:00" },
        ],
        centers,
        from: "2027-01-04T00:00:00Z",
        to: "2027-01-11T00:00:00Z",
      }),
    );
    expect(w).toEqual([
      { centerId: A, startsAt: "2027-01-07T17:00:00.000Z", endsAt: "2027-01-07T20:00:00.000Z" },
      { centerId: B, startsAt: "2027-01-09T08:00:00.000Z", endsAt: "2027-01-09T11:00:00.000Z" },
    ]);
  });

  it("skips rules restricted to other session types", () => {
    const w = expandAvailability({
      rules: [rule({ sessionTypeIds: ["other"] })],
      exceptions: [],
      centers,
      from: "2027-01-04T00:00:00Z",
      to: "2027-01-11T00:00:00Z",
      sessionTypeId: "st-1h",
    });
    expect(w.size).toBe(0);
  });
});

describe("computeFreeSlots", () => {
  const base = {
    from: "2027-01-04T00:00:00Z",
    to: "2027-01-11T00:00:00Z",
    centers,
    rules: [rule()],
    exceptions: [],
    sessionType: oneHour,
    lessons: [] as LessonRef[],
    externalEvents: [],
  };

  it("lists every 15-minute start where 1h fits in 18:00–21:00", () => {
    const s = computeFreeSlots(base);
    expect(s).toHaveLength(9); // 18:00 … 20:00
    expect(s[0]).toMatchObject({ centerId: A, startsAt: "2027-01-05T17:00:00.000Z", endsAt: "2027-01-05T18:00:00.000Z" });
    expect(s.at(-1)?.startsAt).toBe("2027-01-05T19:00:00.000Z");
  });

  it("removes booked lessons at the same center (no travel buffer)", () => {
    const s = computeFreeSlots({
      ...base,
      stepMinutes: 60,
      lessons: [{ id: "l1", centerId: A, status: "confirmed", startsAt: "2027-01-05T18:00:00+01:00", endsAt: "2027-01-05T19:00:00+01:00" }],
    });
    expect(times(s)).toEqual(["2027-01-05T18:00:00.000Z", "2027-01-05T19:00:00.000Z"]);
  });

  it("ignores cancelled lessons", () => {
    const s = computeFreeSlots({
      ...base,
      stepMinutes: 60,
      lessons: [{ id: "l1", centerId: A, status: "cancelled", startsAt: "2027-01-05T18:00:00+01:00", endsAt: "2027-01-05T19:00:00+01:00" }],
    });
    expect(s).toHaveLength(3);
  });

  it("adds travel time around lessons at another center", () => {
    // Lesson at B 17:00–18:00 local, 30 min travel → A is free from 18:30.
    const s = computeFreeSlots({
      ...base,
      lessons: [{ id: "l1", centerId: B, status: "confirmed", startsAt: "2027-01-05T17:00:00+01:00", endsAt: "2027-01-05T18:00:00+01:00" }],
      travelTimes: [{ centerAId: A, centerBId: B, minutes: 30 }],
    });
    expect(s[0]?.startsAt).toBe("2027-01-05T17:30:00.000Z");
  });

  it("uses the default travel time when none is configured", () => {
    const s = computeFreeSlots({
      ...base,
      defaultTravelMinutes: 45,
      lessons: [{ id: "l1", centerId: B, status: "confirmed", startsAt: "2027-01-05T17:00:00+01:00", endsAt: "2027-01-05T18:00:00+01:00" }],
    });
    expect(s[0]?.startsAt).toBe("2027-01-05T17:45:00.000Z");
  });

  it("blocks personal calendar events and court blocks", () => {
    const s = computeFreeSlots({
      ...base,
      stepMinutes: 60,
      externalEvents: [{ startsAt: "2027-01-05T19:00:00+01:00", endsAt: "2027-01-05T19:30:00+01:00" }],
      courtBlocks: [{ centerId: A, startsAt: "2027-01-05T20:00:00+01:00", endsAt: "2027-01-05T21:00:00+01:00" }],
    });
    expect(times(s)).toEqual(["2027-01-05T17:00:00.000Z"]); // only 18:00–19:00 is left
    const fine = computeFreeSlots({
      ...base,
      externalEvents: [{ startsAt: "2027-01-05T19:00:00+01:00", endsAt: "2027-01-05T19:30:00+01:00" }],
    });
    expect(times(fine)).toEqual([
      "2027-01-05T17:00:00.000Z",
      "2027-01-05T18:30:00.000Z",
      "2027-01-05T18:45:00.000Z",
      "2027-01-05T19:00:00.000Z",
    ]);
  });

  it("applies minimum notice", () => {
    const s = computeFreeSlots({ ...base, now: "2027-01-05T16:10:00Z", minNoticeMinutes: 60 });
    expect(s[0]?.startsAt).toBe("2027-01-05T17:15:00.000Z");
  });

  it("only offers a session at its centers", () => {
    const s = computeFreeSlots({ ...base, sessionType: { ...oneHour, centerIds: [B] } });
    expect(s).toHaveLength(0);
  });

  it("returns nothing when the session is longer than the window", () => {
    const s = computeFreeSlots({ ...base, sessionType: { ...oneHour, durationMinutes: 240 } });
    expect(s).toHaveLength(0);
  });
});

describe("findLessonConflicts", () => {
  const existing: LessonRef[] = [
    { id: "l1", centerId: A, status: "confirmed", startsAt: "2027-01-05T18:00:00+01:00", endsAt: "2027-01-05T19:00:00+01:00" },
  ];
  it("detects overlap", () => {
    expect(
      findLessonConflicts({ centerId: A, startsAt: "2027-01-05T18:30:00+01:00", endsAt: "2027-01-05T19:30:00+01:00" }, existing),
    ).toEqual([{ lessonId: "l1", reason: "overlap" }]);
  });
  it("allows back-to-back at the same center", () => {
    expect(
      findLessonConflicts({ centerId: A, startsAt: "2027-01-05T19:00:00+01:00", endsAt: "2027-01-05T20:00:00+01:00" }, existing),
    ).toEqual([]);
  });
  it("detects missing travel time to another center", () => {
    expect(
      findLessonConflicts({ centerId: B, startsAt: "2027-01-05T19:15:00+01:00", endsAt: "2027-01-05T20:15:00+01:00" }, existing, [
        { centerAId: A, centerBId: B, minutes: 30 },
      ]),
    ).toEqual([{ lessonId: "l1", reason: "travel" }]);
  });
  it("ignores the lesson being moved", () => {
    expect(
      findLessonConflicts({ id: "l1", centerId: A, startsAt: "2027-01-05T18:30:00+01:00", endsAt: "2027-01-05T19:30:00+01:00" }, existing),
    ).toEqual([]);
  });
});
