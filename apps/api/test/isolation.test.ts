import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser } from "../src/db.js";
import { setupTestApp } from "./helpers.js";

/**
 * Multi-tenant proof: coach B never sees or changes coach A's data,
 * through the API or with direct SQL under RLS.
 */
const t = setupTestApp();
let a: Awaited<ReturnType<typeof t.createUser>>;
let b: Awaited<ReturnType<typeof t.createUser>>;
let centerA: string;
let sessionA: string;

beforeAll(async () => {
  a = await t.createUser({ coach: true });
  b = await t.createUser({ coach: true });
  centerA = (await a.call("POST", "/v1/centers", { name: "Club A secret", courtCount: 2 })).body.id;
  sessionA = (
    await a.call("POST", "/v1/session-types", { name: "Cours A", durationMinutes: 60, prices: [{ centerId: centerA, priceCents: 5000 }] })
  ).body.id;
  await a.call("POST", "/v1/availability-rules", {
    centerId: centerA,
    weekdays: [2],
    startTime: "18:00",
    endTime: "21:00",
    validFrom: "2027-01-01",
  });
  await a.call("POST", "/v1/lessons", { centerId: centerA, sessionTypeId: sessionA, startsAt: "2027-01-05T18:00:00+01:00" });
});

afterAll(() => t.close());

describe("isolation between coaches (API)", () => {
  it("lists nothing of the other coach", async () => {
    for (const path of ["/v1/centers", "/v1/session-types", "/v1/availability-rules", "/v1/travel-times", "/v1/students"]) {
      const r = await b.call("GET", path);
      expect(r.status, path).toBe(200);
      expect(r.body, path).toEqual([]);
    }
    const logs = await b.call("GET", "/v1/audit-logs");
    expect(logs.body.map((l: { entity: string }) => l.entity)).toEqual(["coach"]); // only its own sign-up
    const lessons = await b.call("GET", "/v1/lessons?from=2027-01-01T00:00:00Z&to=2027-02-01T00:00:00Z");
    expect(lessons.body).toEqual([]);
    const agenda = await b.call("GET", "/v1/agenda?from=2027-01-04T00:00:00Z&to=2027-01-11T00:00:00Z");
    expect(agenda.body.windows).toEqual([]);
    expect(agenda.body.lessons).toEqual([]);
  });

  it("cannot read, change or delete the other coach's rows", async () => {
    expect((await b.call("PATCH", `/v1/centers/${centerA}`, { name: "piraté" })).status).toBe(404);
    expect((await b.call("DELETE", `/v1/centers/${centerA}`)).status).toBe(404);
    expect((await b.call("DELETE", `/v1/session-types/${sessionA}`)).status).toBe(404);
    const slots = await b.call("GET", `/v1/slots?from=2027-01-04T00:00:00Z&to=2027-01-11T00:00:00Z&sessionTypeId=${sessionA}`);
    expect(slots.status).toBe(404);
  });

  it("cannot attach its own rows to the other coach's center", async () => {
    const r = await b.call("POST", "/v1/availability-rules", {
      centerId: centerA,
      weekdays: [3],
      startTime: "09:00",
      endTime: "10:00",
      validFrom: "2027-01-01",
    });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
  });

  it("cannot act for a coach it does not assist (x-coach-id)", async () => {
    const res = await t.app.request("/v1/centers", { headers: { "x-dev-user-id": b.id, "x-coach-id": a.coachId! } });
    expect(res.status).toBe(403);
  });

  it("an assistant added by coach A sees A's data", async () => {
    const helper = await t.createUser();
    await t.sql`insert into coach_members (coach_id, profile_id) values (${a.coachId}, ${helper.id})`;
    const r = await helper.call("GET", "/v1/centers");
    expect(r.body.map((c: { id: string }) => c.id)).toEqual([centerA]);
  });
});

describe("isolation between coaches (direct SQL under RLS)", () => {
  const tables = [
    "coaches", "centers", "courts", "session_types", "session_prices", "availability_rules",
    "availability_exceptions", "external_events", "lessons", "bookings", "coach_students", "audit_logs",
  ];

  it("RLS hides every coach-owned table", async () => {
    await asUser(t.sql, b.id, async (tx) => {
      for (const table of tables) {
        const column = table === "coaches" ? "id" : "coach_id";
        const rows = await tx.unsafe(`select ${column} as coach_id from public.${table}`);
        expect(rows.every((r) => r.coachId !== a.coachId), table).toBe(true);
      }
    });
  });

  it("RLS refuses writes into another tenant", async () => {
    await expect(
      asUser(t.sql, b.id, (tx) => tx`insert into centers (coach_id, name) values (${a.coachId}, 'intrus')`),
    ).rejects.toThrow(/row-level security/);
    const updated = await asUser(t.sql, b.id, (tx) => tx`update centers set name = 'x' where coach_id = ${a.coachId}`);
    expect(updated.count).toBe(0);
  });

  it("integration tokens are not readable by users", async () => {
    await expect(asUser(t.sql, a.id, (tx) => tx`select encrypted_tokens from integrations`)).rejects.toThrow(/permission denied/);
  });

  it("an anonymous request is rejected", async () => {
    const res = await t.app.request("/v1/centers");
    expect(res.status).toBe(401);
  });
});
