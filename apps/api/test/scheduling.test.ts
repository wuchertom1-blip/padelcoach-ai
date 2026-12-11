import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestApp } from "./helpers.js";

const t = setupTestApp();
let coach: Awaited<ReturnType<typeof t.createUser>>;
let clubA: string;
let clubB: string;
let solo: string;

const WEEK = "from=2027-01-04T00:00:00Z&to=2027-01-11T00:00:00Z";

beforeAll(async () => {
  coach = await t.createUser({ coach: true });
  clubA = (await coach.call("POST", "/v1/centers", { name: "Club A", courtCount: 4, paymentRule: "in_app" })).body.id;
  clubB = (await coach.call("POST", "/v1/centers", { name: "Club B", paymentRule: "on_site" })).body.id;
  solo = (
    await coach.call("POST", "/v1/session-types", {
      name: "Individuel 1h",
      durationMinutes: 60,
      prices: [
        { centerId: clubA, priceCents: 5000 },
        { centerId: clubB, priceCents: 4500 },
      ],
    })
  ).body.id;
  // Tuesday & Thursday 18–21 at A, Tuesday 15–18 at B.
  await coach.call("POST", "/v1/availability-rules", { centerId: clubA, weekdays: [2, 4], startTime: "18:00", endTime: "21:00", validFrom: "2027-01-01" });
  await coach.call("POST", "/v1/availability-rules", { centerId: clubB, weekdays: [2], startTime: "15:00", endTime: "18:00", validFrom: "2027-01-01" });
  await coach.call("PUT", "/v1/travel-times", [{ centerAId: clubA, centerBId: clubB, minutes: 30 }]);
});

afterAll(() => t.close());

describe("centers and session types", () => {
  it("creates courts with the center", async () => {
    const [row] = await t.sql`select count(*)::int as count from courts where center_id = ${clubA}`;
    expect(row?.count).toBe(4);
  });

  it("returns prices per center", async () => {
    const r = await coach.call("GET", "/v1/session-types");
    expect(r.body[0].prices).toEqual(
      expect.arrayContaining([
        { centerId: clubA, priceCents: 5000 },
        { centerId: clubB, priceCents: 4500 },
      ]),
    );
  });

  it("validates input in French", async () => {
    const r = await coach.call("POST", "/v1/availability-rules", { centerId: clubA, weekdays: [1], startTime: "20:00", endTime: "18:00", validFrom: "2027-01-01" });
    expect(r.status).toBe(400);
    expect(r.body.details[0].message).toMatch(/après/);
  });
});

describe("agenda and free slots", () => {
  it("expands availability windows for the week", async () => {
    const r = await coach.call("GET", `/v1/agenda?${WEEK}`);
    expect(r.status).toBe(200);
    expect(r.body.windows).toHaveLength(3);
  });

  it("computes slots, then removes them when a lesson is booked (with travel time)", async () => {
    const before = await coach.call("GET", `/v1/slots?${WEEK}&sessionTypeId=${solo}&centerId=${clubA}`);
    const tuesdayA = before.body.filter((s: { startsAt: string }) => s.startsAt.startsWith("2027-01-05"));
    expect(tuesdayA[0].startsAt).toBe("2027-01-05T17:00:00.000Z");

    // Lesson at B 17:15–18:15 local; 30 min travel → A is free from 18:45 local (17:45Z).
    const lesson = await coach.call("POST", "/v1/lessons", { centerId: clubB, sessionTypeId: solo, startsAt: "2027-01-05T17:15:00+01:00" });
    expect(lesson.status).toBe(201);
    expect(lesson.body.endsAt).toBe("2027-01-05T17:15:00.000Z"); // end computed from the session duration
    const after = await coach.call("GET", `/v1/slots?${WEEK}&sessionTypeId=${solo}&centerId=${clubA}`);
    const firstA = after.body.find((s: { startsAt: string }) => s.startsAt.startsWith("2027-01-05"));
    expect(firstA.startsAt).toBe("2027-01-05T17:45:00.000Z");
  });

  it("refuses an overlapping lesson and one without travel time", async () => {
    const overlap = await coach.call("POST", "/v1/lessons", { centerId: clubB, sessionTypeId: solo, startsAt: "2027-01-05T17:00:00+01:00" });
    expect(overlap.status).toBe(409);
    const travel = await coach.call("POST", "/v1/lessons", { centerId: clubA, sessionTypeId: solo, startsAt: "2027-01-05T18:30:00+01:00" });
    expect(travel.status).toBe(409);
    expect(travel.body.error).toMatch(/trajet/);
  });

  it("the database refuses double booking even if two requests race", async () => {
    const st = { centerId: clubA, sessionTypeId: solo, startsAt: "2027-01-07T19:00:00+01:00" };
    const results = await Promise.all([coach.call("POST", "/v1/lessons", st), coach.call("POST", "/v1/lessons", st)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it("closed exceptions remove availability", async () => {
    await coach.call("POST", "/v1/availability-exceptions", {
      kind: "closed",
      centerId: null,
      startsAt: "2027-01-07T00:00:00+01:00",
      endsAt: "2027-01-08T00:00:00+01:00",
      reason: "Tournoi",
    });
    const r = await coach.call("GET", `/v1/agenda?${WEEK}`);
    expect(r.body.windows.some((w: { startsAt: string }) => w.startsAt.startsWith("2027-01-07"))).toBe(false);
  });

  it("cancelling a lesson frees its slot and is written to the audit log", async () => {
    const lessons = await coach.call("GET", `/v1/lessons?${WEEK}`);
    const id = lessons.body[0].id;
    const r = await coach.call("PATCH", `/v1/lessons/${id}`, { status: "cancelled" });
    expect(r.body.status).toBe("cancelled");
    const logs = await coach.call("GET", "/v1/audit-logs");
    expect(logs.body.some((l: { action: string; entityId: string }) => l.action === "cancel" && l.entityId === id)).toBe(true);
  });

  it("archiving a center removes its rules", async () => {
    const tmp = (await coach.call("POST", "/v1/centers", { name: "Temp" })).body.id;
    await coach.call("POST", "/v1/availability-rules", { centerId: tmp, weekdays: [5], startTime: "10:00", endTime: "12:00", validFrom: "2027-01-01" });
    expect((await coach.call("DELETE", `/v1/centers/${tmp}`)).status).toBe(204);
    const rules = await coach.call("GET", "/v1/availability-rules");
    expect(rules.body.some((r: { centerId: string }) => r.centerId === tmp)).toBe(false);
  });
});
