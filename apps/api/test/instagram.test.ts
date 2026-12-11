import { randomUUID } from "node:crypto";
import { DateTime } from "luxon";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runBroadcastRules } from "../src/services/broadcasts.js";
import { processCourts } from "../src/services/courts.js";
import { setupTestApp } from "./helpers.js";

/** Instagram (fake Graph API), visuals, courts by center mode, communication agent. */
const t = setupTestApp();
const ZONE = "Europe/Paris";
let coach: Awaited<ReturnType<typeof t.createUser>>;
let slug: string;
let club: string;
let notify: string;
let provided: string;
let solo: string;
const today = DateTime.now().setZone(ZONE).toISODate()!;
const at = (daysAhead: number, hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return DateTime.now().setZone(ZONE).plus({ days: daysAhead }).set({ hour: h, minute: m, second: 0, millisecond: 0 }).toUTC().toISO()!;
};
let n = 0;
const book = async (centerId: string, startsAt: string) => {
  const r = await t.pub("POST", `/public/coaches/${slug}/bookings`, {
    consent: true,
    sessionTypeId: solo,
    centerId,
    startsAt,
    student: { firstName: "Élève", lastName: `Ig${++n}`, email: `ig${n}-${randomUUID().slice(0, 6)}@example.com`, phone: "+33 6 11 22 33 44" },
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const [l] = await t.sql`select l.id from lessons l join bookings b on b.lesson_id = l.id where b.id = ${r.body.bookingId}`;
  return l!.id as string;
};
const isPng = (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;

beforeAll(async () => {
  coach = await t.createUser({ coach: true });
  slug = (await coach.call("GET", "/v1/me")).body.coaches[0].slug;
  club = (await coach.call("POST", "/v1/centers", { name: "Padel Club Lyon", paymentRule: "on_site", courtMode: "playtomic_assist", courtAlertHours: 48, playtomicUrl: "https://playtomic.io/padel-club-lyon/abc" })).body.id;
  notify = (await coach.call("POST", "/v1/centers", { name: "Urban Padel", paymentRule: "on_site", courtMode: "notify_club", contactEmail: "accueil@urban-padel.example" })).body.id;
  provided = (await coach.call("POST", "/v1/centers", { name: "Club Partenaire", paymentRule: "on_site", courtMode: "club_provided" })).body.id;
  solo = (await coach.call("POST", "/v1/session-types", { name: "Individuel", durationMinutes: 60, prices: [club, notify, provided].map((centerId) => ({ centerId, priceCents: 4500 })) })).body.id;
  for (const centerId of [club, notify, provided]) {
    await coach.call("POST", "/v1/availability-rules", { centerId, weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: "08:00", endTime: "21:00", validFrom: today });
  }
});

afterAll(() => t.close());

describe("instagram", () => {
  it("renders the free-slots visual in both formats and serves it publicly", async () => {
    await coach.call("PATCH", "/v1/instagram/settings", { brandColor: "#0ea5e9", caption: "#padel #lyon" });
    for (const format of ["story", "post"] as const) {
      const v = await coach.call("POST", "/v1/instagram/visual", { format, horizonDays: 3 });
      expect(v.status, JSON.stringify(v.body)).toBe(201);
      expect(v.body.count).toBeGreaterThan(0);
      expect(v.body.caption).toMatch(/#padel #lyon$/);
      const res = await t.app.request(new URL(v.body.url).pathname);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/png");
      expect(isPng(new Uint8Array(await res.arrayBuffer()))).toBe(true);
    }
    expect((await t.app.request(`/public/media/${randomUUID()}.png`)).status).toBe(404);
  });

  it("connects the sandbox account, then a story waits for approval and is published once", async () => {
    expect((await coach.call("POST", "/v1/instagram/drafts", { format: "story" })).status).toBe(400);
    expect((await coach.call("POST", "/v1/instagram/connect")).body).toEqual({ connected: true });
    expect((await coach.call("GET", "/v1/instagram")).body).toMatchObject({ connected: true, username: "coach.sandbox", sandbox: true, brandColor: "#0ea5e9" });

    const d = await coach.call("POST", "/v1/instagram/drafts", { format: "story", horizonDays: 5 });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    expect(d.body).toMatchObject({ channel: "instagram_story", status: "proposed" });
    expect(t.social.published).toHaveLength(0);
    const sent = await coach.call("POST", `/v1/broadcasts/${d.body.id}/send`, {});
    expect(sent.body.status).toBe("sent");
    expect(t.social.published).toHaveLength(1);
    expect(t.social.published[0]).toMatchObject({ kind: "story", imageUrl: d.body.mediaUrl });
    expect((await coach.call("POST", `/v1/broadcasts/${d.body.id}/send`, {})).status).toBe(409);
  });

  it("runs a recurring Instagram post rule and generates the visual at publish time", async () => {
    const local = DateTime.now().setZone(ZONE);
    const rule = await coach.call("POST", "/v1/broadcast-rules", {
      channel: "instagram_post",
      weekday: local.weekday,
      time: local.minus({ minutes: 5 }).toFormat("HH:mm"),
      requireApproval: false,
    });
    expect(rule.status, JSON.stringify(rule.body)).toBe(201);
    const before = t.social.published.length;
    await runBroadcastRules(t.deps, new Date());
    const posts = t.social.published.slice(before).filter((p) => p.kind === "post");
    expect(posts).toHaveLength(1);
    expect(posts[0]!.caption).toMatch(/créneaux/i);
    const [b] = await t.sql`select status, media_url from broadcasts where rule_id = ${rule.body.id}`;
    expect(b).toMatchObject({ status: "sent" });
    expect(b!.mediaUrl).toMatch(/\/public\/media\/.+\.png$/);
    await coach.call("DELETE", `/v1/broadcast-rules/${rule.body.id}`);
  });
});

describe("courts", () => {
  it("handles each center's court mode and alerts the coach once before the lesson", async () => {
    const pl = await book(club, at(1, "10:00"));
    const nc = await book(notify, at(2, "10:00"));
    const cp = await book(provided, at(2, "12:00"));

    const pending = (await coach.call("GET", "/v1/courts/pending")).body;
    const mine = pending.find((p: any) => p.id === pl);
    expect(mine).toMatchObject({ courtStatus: "to_book", courtMode: "playtomic_assist", playtomicUrl: "https://playtomic.io/padel-club-lyon/abc" });

    const r = await processCourts(t.deps, new Date(), coach.coachId);
    expect(r).toMatchObject({ notNeeded: 1, requested: 1 });
    const status = async (id: string) => ((await t.sql`select court_status from lessons where id = ${id}`)[0]!.courtStatus as string);
    expect(await status(cp)).toBe("not_needed");
    expect(await status(nc)).toBe("requested");
    // The playtomic lesson is in less than 48 h: the coach gets one alert.
    expect(await status(pl)).toBe("to_book");
    const alerts = t.email.outbox.filter((m) => m.subject.startsWith("Terrain pas encore réservé"));
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.text).toContain("https://playtomic.io/padel-club-lyon/abc");
    await processCourts(t.deps, new Date(), coach.coachId);
    expect(t.email.outbox.filter((m) => m.subject.startsWith("Terrain pas encore réservé"))).toHaveLength(1);

    // The club confirms through the link in its email.
    const mail = t.email.outbox.find((m) => m.to === "accueil@urban-padel.example")!;
    expect(mail.subject).toMatch(/Demande de terrain/);
    const link = new URL(/https?:\/\/\S+\/public\/court\/\S+/.exec(mail.text)![0]);
    const page = await t.app.request(link.pathname);
    expect(await page.text()).toContain("Terrain réservé");
    const done = await t.app.request(link.pathname, { method: "POST", body: new URLSearchParams({ reference: "Terrain 3" }), headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect(await done.text()).toContain("Merci, c'est noté");
    const [l] = await t.sql`select court_status, court_reference from lessons where id = ${nc}`;
    expect(l).toMatchObject({ courtStatus: "booked", courtReference: "Terrain 3" });
    expect((await t.app.request("/public/court/forged.token")).status).toBe(404);

    // The coach marks the Playtomic one as booked.
    expect((await coach.call("POST", `/v1/lessons/${pl}/court`, { status: "booked" })).body.courtStatus).toBe("booked");
  });
});

describe("communication agent", () => {
  const chat = async (text: string) => {
    const r = await coach.call("POST", "/v1/ai/chat", { text });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body.message;
  };

  it("prepares an Instagram story with its visual, published only after validation", async () => {
    const before = t.social.published.length;
    const m = await chat("Publie mes créneaux libres de la semaine en story Instagram.");
    expect(m.agent).toBe("communication");
    const image = m.cards.find((c: any) => c.type === "image");
    expect(image).toMatchObject({ format: "story" });
    const action = m.cards.find((c: any) => c.type === "action");
    expect(action).toMatchObject({ status: "proposed", sensitive: true });
    expect(t.social.published.length).toBe(before);
    const ok = await coach.call("POST", `/v1/ai/actions/${action.actionId}/confirm`);
    expect(ok.body.status, JSON.stringify(ok.body)).toBe("executed");
    expect(t.social.published.length).toBe(before + 1);
    expect(t.social.published.at(-1)!.imageUrl).toBe(image.url);
  });

  it("sets up a weekly WhatsApp group announcement from the chat", async () => {
    await coach.call("POST", "/v1/whatsapp/connect", { mode: "sandbox" });
    await coach.call("POST", "/v1/whatsapp/groups", { subject: "Padel Lyon - créneaux" });
    const m = await chat("Annonce mes créneaux dans le groupe WhatsApp chaque dimanche à 18h");
    const action = m.cards.find((c: any) => c.type === "action");
    expect(action.summary).toMatch(/chaque dimanche à 18h/);
    await coach.call("POST", `/v1/ai/actions/${action.actionId}/confirm`);
    const rules = (await coach.call("GET", "/v1/broadcast-rules")).body.filter((r: any) => r.channel === "whatsapp_group");
    expect(rules).toEqual([expect.objectContaining({ weekday: 7, time: "18:00", requireApproval: true })]);
    const undo = await coach.call("POST", `/v1/ai/actions/${action.actionId}/undo`);
    expect(undo.status).toBe(200);
    expect((await coach.call("GET", "/v1/broadcast-rules")).body.filter((r: any) => r.channel === "whatsapp_group")).toHaveLength(0);
  });
});
