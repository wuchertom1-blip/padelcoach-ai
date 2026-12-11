import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sign } from "../src/crypto.js";
import { setupTestApp } from "./helpers.js";

const t = setupTestApp();
let coach: Awaited<ReturnType<typeof t.createUser>>;
let club: string;
let solo: string;
const WEEK = "from=2027-01-04T00:00:00Z&to=2027-01-11T00:00:00Z";

beforeAll(async () => {
  coach = await t.createUser({ coach: true });
  club = (await coach.call("POST", "/v1/centers", { name: "Club" })).body.id;
  solo = (await coach.call("POST", "/v1/session-types", { name: "1h", durationMinutes: 60, prices: [{ centerId: club, priceCents: 4000 }] })).body.id;
  await coach.call("POST", "/v1/availability-rules", { centerId: club, weekdays: [2], startTime: "18:00", endTime: "21:00", validFrom: "2027-01-01" });
});

afterAll(() => t.close());

async function connect() {
  const { body } = await coach.call("POST", "/v1/integrations/google/connect");
  const url = new URL(body.url);
  const res = await t.app.request(`/integrations/google/callback?${url.searchParams}`);
  return res;
}

const slotCount = async () => (await coach.call("GET", `/v1/slots?${WEEK}&sessionTypeId=${solo}`)).body.length;

describe("Google Calendar sync (fake provider)", () => {
  it("connects through OAuth and redirects back to the app", async () => {
    const res = await connect();
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("google=connected");
    const status = await coach.call("GET", "/v1/integrations/google");
    expect(status.body.connected).toBe(true);
  });

  it("stores tokens encrypted", async () => {
    const [row] = await t.sql`select encrypted_tokens from integrations where coach_id = ${coach.coachId}`;
    expect(row!.encryptedTokens).not.toContain("fake-access");
  });

  it("personal events block slots, and deleting them frees the slots", async () => {
    const before = await slotCount();
    const id = t.calendar.addPersonalEvent({ title: "Dentiste", startsAt: "2027-01-05T18:00:00+01:00", endsAt: "2027-01-05T19:00:00+01:00" });
    t.calendar.addPersonalEvent({ title: "Libre", startsAt: "2027-01-05T19:00:00+01:00", endsAt: "2027-01-05T20:00:00+01:00", transparency: "transparent" });
    await coach.call("POST", "/v1/integrations/google/sync");
    expect(await slotCount()).toBe(before - 4); // 18:00, 18:15, 18:30, 18:45 starts gone; "free" event ignored
    const agenda = await coach.call("GET", `/v1/agenda?${WEEK}`);
    expect(agenda.body.externalEvents.map((e: { title: string }) => e.title)).toEqual(["Dentiste"]);

    t.calendar.removeEvent(id);
    await coach.call("POST", "/v1/integrations/google/sync");
    expect(await slotCount()).toBe(before);
  });

  it("pushes lessons to the calendar and does not block them twice", async () => {
    const lesson = await coach.call("POST", "/v1/lessons", { centerId: club, sessionTypeId: solo, startsAt: "2027-01-05T20:00:00+01:00" });
    expect(lesson.status).toBe(201);
    const pushed = t.calendar.all().find((e) => e.lessonId === lesson.body.id);
    expect(pushed?.title).toContain("1h");
    await coach.call("POST", "/v1/integrations/google/sync");
    const agenda = await coach.call("GET", `/v1/agenda?${WEEK}`);
    expect(agenda.body.externalEvents).toHaveLength(0);

    await coach.call("PATCH", `/v1/lessons/${lesson.body.id}`, { status: "cancelled" });
    expect(t.calendar.all().find((e) => e.lessonId === lesson.body.id)).toBeUndefined();
  });

  it("webhook requires a valid signed channel token", async () => {
    const bad = await t.app.request("/webhooks/google-calendar", { method: "POST", headers: { "x-goog-channel-token": "nope" } });
    expect(bad.status).toBe(401);
    t.calendar.addPersonalEvent({ title: "Kiné", startsAt: "2027-01-05T18:00:00+01:00", endsAt: "2027-01-05T18:30:00+01:00" });
    const ok = await t.app.request("/webhooks/google-calendar", {
      method: "POST",
      headers: { "x-goog-channel-token": sign(`gcal:${coach.coachId}`, t.deps.env.TOKEN_ENCRYPTION_KEY), "x-goog-resource-state": "exists" },
    });
    expect(ok.status).toBe(204);
    const agenda = await coach.call("GET", `/v1/agenda?${WEEK}`);
    expect(agenda.body.externalEvents.map((e: { title: string }) => e.title)).toEqual(["Kiné"]);
  });

  it("rejects a forged OAuth state", async () => {
    const res = await t.app.request("/integrations/google/callback?code=fake-code&state=forged.state");
    expect(res.status).toBe(400);
  });

  it("disconnecting removes personal events", async () => {
    expect((await coach.call("DELETE", "/v1/integrations/google")).status).toBe(204);
    const agenda = await coach.call("GET", `/v1/agenda?${WEEK}`);
    expect(agenda.body.externalEvents).toHaveLength(0);
  });
});
