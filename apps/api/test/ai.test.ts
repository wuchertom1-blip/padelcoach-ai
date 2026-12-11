import { randomUUID } from "node:crypto";
import { DateTime } from "luxon";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestApp } from "./helpers.js";

/** The chat runs on the rule-based fake model: same orchestrator, agents, tools and cards as with Claude. */
const t = setupTestApp();
const ZONE = "Europe/Paris";
let coach: Awaited<ReturnType<typeof t.createUser>>;
let club: string;
let solo: string;
const students: Record<string, { id: string; email: string }> = {};

const at = (days: number, hour: number) =>
  DateTime.now().setZone(ZONE).plus({ days }).set({ hour, minute: 0, second: 0, millisecond: 0 }).toUTC().toISO()!;

async function lessonWith(studentId: string, startsAt: string, opts: { status?: string; paymentStatus?: string; lessonStatus?: string } = {}) {
  const [l] = await t.sql`
    insert into lessons (coach_id, center_id, session_type_id, starts_at, ends_at, status)
    values (${coach.coachId}, ${club}, ${solo}, ${startsAt}, ${new Date(Date.parse(startsAt) + 3_600_000).toISOString()}, ${opts.lessonStatus ?? "confirmed"})
    returning id`;
  const [b] = await t.sql`
    insert into bookings (coach_id, lesson_id, student_id, status, payment_status, payment_mode, price_cents)
    values (${coach.coachId}, ${l!.id}, ${studentId}, ${opts.status ?? "booked"}, ${opts.paymentStatus ?? "pending"}, 'on_site', 4500)
    returning id`;
  return { lessonId: l!.id as string, bookingId: b!.id as string };
}

async function chat(text: string, conversationId?: string) {
  const r = await coach.call("POST", "/v1/ai/chat", { text, conversationId });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { conversationId: string; message: { text: string; agent: string; cards: any[] } };
}

const actionOf = (m: { cards: any[] }) => m.cards.find((c) => c.type === "action");

beforeAll(async () => {
  coach = await t.createUser({ coach: true });
  club = (await coach.call("POST", "/v1/centers", { name: "Club A", paymentRule: "on_site" })).body.id;
  await coach.call("POST", "/v1/centers", { name: "Urban Padel", paymentRule: "on_site" });
  solo = (await coach.call("POST", "/v1/session-types", { name: "Individuel", durationMinutes: 60, prices: [{ centerId: club, priceCents: 4500 }] })).body.id;
  for (const [first, last] of [["Léa", "Martin"], ["Thomas", "Petit"], ["Hugo", "Bernard"], ["Marie", "Dubois"]] as const) {
    const email = `${first.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")}-${randomUUID().slice(0, 6)}@example.com`;
    const s = await coach.call("POST", "/v1/students", { firstName: first, lastName: last, email, level: 2.5 });
    expect(s.status).toBe(201);
    students[first] = { id: s.body.id, email };
  }
});

afterAll(() => t.close());

describe("orchestrator", () => {
  it("answers small talk itself and routes requests to the right agent", async () => {
    const hello = await chat("Bonjour, tu sais faire quoi ?");
    expect(hello.message.agent).toBe("orchestrator");
    expect(hello.message.text).toMatch(/planning/);
    const routed = await chat("Qui me doit de l'argent ?", hello.conversationId);
    expect(routed.message.agent).toBe("admin");
    expect(routed.conversationId).toBe(hello.conversationId);
    const conv = (await coach.call("GET", `/v1/ai/conversations/${hello.conversationId}`)).body;
    expect(conv.messages.map((m: { role: string }) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
  });

  it("sends earlier turns back to the model as plain text only", async () => {
    const before = t.llm.requests.length;
    const first = await chat("Bonjour");
    await chat("Bonjour encore", first.conversationId);
    const req = t.llm.requests[before + 1]!;
    expect(req.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(req.messages.flatMap((m) => m.content).every((b) => b.type === "text")).toBe(true);
    expect(req.context).toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});

describe("planning agent", () => {
  it("proposes availability, creates it only once confirmed, and undoes it", async () => {
    const r = await chat("Ajoute des dispos mardi et jeudi 18h-21h à Club A pour tout le mois de janvier");
    expect(r.message.agent).toBe("planning");
    const card = actionOf(r.message);
    expect(card).toMatchObject({ status: "proposed", sensitive: false });
    expect(card.summary).toMatch(/mardi et jeudi 18h-21h à Club A/);
    expect((await coach.call("GET", "/v1/availability-rules")).body).toHaveLength(0);

    const ok = await coach.call("POST", `/v1/ai/actions/${card.actionId}/confirm`);
    expect(ok.body).toMatchObject({ status: "executed", undoable: true });
    const rules = (await coach.call("GET", "/v1/availability-rules")).body;
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ weekdays: [2, 4], startTime: "18:00", centerId: club });
    expect(rules[0].validFrom).toMatch(/-01-01$/);

    // A double click does not run it twice.
    expect((await coach.call("POST", `/v1/ai/actions/${card.actionId}/confirm`)).status).toBe(409);

    const undo = await coach.call("POST", `/v1/ai/actions/${card.actionId}/undo`);
    expect(undo.body.status).toBe("undone");
    expect((await coach.call("GET", "/v1/availability-rules")).body).toHaveLength(0);

    const [log] = await t.sql`select actor_kind, action from audit_logs where coach_id = ${coach.coachId} and entity = 'ai:create_availability' order by id desc limit 1`;
    expect(log).toMatchObject({ actorKind: "agent", action: "undo" });
  });

  it("moves Léa's lesson to Friday, same time, and tells her once confirmed (sensitive)", async () => {
    const start = at(1, 10);
    const { lessonId } = await lessonWith(students.Léa!.id, start);
    const r = await chat("Déplace le cours de Léa de demain à vendredi même heure et préviens-la");
    const card = actionOf(r.message);
    expect(card.sensitive).toBe(true);
    expect(card.details.find((d: { label: string }) => d.label === "Prévenir").value).toMatch(/oui/);
    expect(t.email.to(students.Léa!.email)).toHaveLength(0);

    await coach.call("POST", `/v1/ai/actions/${card.actionId}/confirm`);
    const [l] = await t.sql`select starts_at from lessons where id = ${lessonId}`;
    const moved = DateTime.fromJSDate(l!.startsAt as Date).setZone(ZONE);
    expect(moved.weekday).toBe(5);
    expect(moved.hour).toBe(10);
    expect(moved > DateTime.fromISO(start)).toBe(true);
    const mails = t.email.to(students.Léa!.email);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toMatch(/Cours déplacé/);

    await coach.call("POST", `/v1/ai/actions/${card.actionId}/undo`);
    const [back] = await t.sql`select starts_at from lessons where id = ${lessonId}`;
    expect((back!.startsAt as Date).toISOString()).toBe(new Date(start).toISOString());
  });

  it("refuses a move that clashes with another lesson before showing any card", async () => {
    const tomorrow = DateTime.now().setZone(ZONE).plus({ days: 1 });
    let friday = tomorrow.plus({ days: 1 });
    while (friday.weekday !== 5) friday = friday.plus({ days: 1 });
    const { lessonId } = await lessonWith(students.Marie!.id, at(1, 15));
    await lessonWith(students.Thomas!.id, at(Math.round(friday.startOf("day").diff(DateTime.now().setZone(ZONE).startOf("day"), "days").days), 15));
    const r = await chat("Déplace le cours de Marie de demain à vendredi même heure");
    expect(actionOf(r.message)).toBeUndefined();
    expect(r.message.text).toMatch(/conflit/i);
    const [l] = await t.sql`select starts_at from lessons where id = ${lessonId}`;
    expect((l!.startsAt as Date).toISOString()).toBe(new Date(at(1, 15)).toISOString());
  });

  it("asks a precise question when the student is unknown", async () => {
    const r = await chat("Déplace le cours de Zoé de demain à vendredi même heure");
    expect(actionOf(r.message)).toBeUndefined();
    expect(r.message.text).toMatch(/Zoé/);
  });
});

describe("coach agent", () => {
  it("counts Thomas's lessons since a month and shows his card", async () => {
    for (const d of [-20, -10]) await lessonWith(students.Thomas!.id, at(d, 9), { status: "attended", paymentStatus: "paid", lessonStatus: "completed" });
    const month = DateTime.now().setZone(ZONE).minus({ months: 2 }).setLocale("fr").toFormat("LLLL");
    const r = await chat(`Combien de cours a pris Thomas depuis ${month} et qu'est-ce qu'on a travaillé ?`);
    expect(r.message.agent).toBe("coach");
    expect(r.message.text).toMatch(/Thomas Petit a pris 2 cours/);
    expect(r.message.cards.map((c) => c.type)).toEqual(["student", "chart"]);
  });

  it("turns a dictated report into a lesson note on Hugo's last lesson", async () => {
    const { lessonId } = await lessonWith(students.Hugo!.id, DateTime.now().minus({ hours: 2 }).startOf("hour").toUTC().toISO()!, { status: "attended", lessonStatus: "completed" });
    const r = await chat("Cours avec Hugo terminé : on a fait bandeja et sortie de vitre, il doit travailler son placement au filet");
    const card = actionOf(r.message);
    expect(card.details).toEqual(
      expect.arrayContaining([
        { label: "Travaillé", value: "bandeja et sortie de vitre" },
        { label: "À travailler", value: "son placement au filet" },
      ]),
    );
    await coach.call("POST", `/v1/ai/actions/${card.actionId}/confirm`);
    const [note] = await t.sql`select comment, visibility from lesson_notes where lesson_id = ${lessonId}`;
    expect(note).toMatchObject({ visibility: "private" });
    expect(note!.comment).toMatch(/Travaillé : bandeja/);
    await coach.call("POST", `/v1/ai/actions/${card.actionId}/undo`);
    expect(await t.sql`select 1 from lesson_notes where lesson_id = ${lessonId}`).toHaveLength(0);
  });

  it("prepares a 6-session plan for Marie with her goal", async () => {
    const r = await chat("Prépare-moi un plan de 6 séances pour Marie, objectif passer niveau 3");
    const card = actionOf(r.message);
    expect(card.summary).toMatch(/Marie \(6 séances\)/);
    await coach.call("POST", `/v1/ai/actions/${card.actionId}/confirm`);
    const file = (await coach.call("GET", `/v1/students/${students.Marie!.id}`)).body;
    expect(file.plans[0].sessions).toHaveLength(6);
    expect(file.goals.map((g: { title: string }) => g.title)).toContain("passer niveau 3");
  });

  it("can be cancelled from the card: nothing happens", async () => {
    const r = await chat("Prépare-moi un plan de 4 séances pour Hugo, objectif jouer au filet");
    const card = actionOf(r.message);
    expect((await coach.call("POST", `/v1/ai/actions/${card.actionId}/cancel`)).body.status).toBe("cancelled");
    expect((await coach.call("POST", `/v1/ai/actions/${card.actionId}/confirm`)).status).toBe(409);
    expect((await coach.call("GET", `/v1/students/${students.Hugo!.id}`)).body.plans).toHaveLength(0);
  });
});

describe("admin agent", () => {
  it("lists who owes money and sends payment links once confirmed", async () => {
    const debt = await lessonWith(students.Marie!.id, at(-3, 11), { status: "attended", lessonStatus: "completed" });
    const r = await chat("Qui me doit de l'argent ? Envoie-leur un lien de paiement");
    expect(r.message.agent).toBe("admin");
    const payments = r.message.cards.find((c) => c.type === "payments");
    expect(payments.items.map((i: { bookingId: string }) => i.bookingId)).toContain(debt.bookingId);
    const card = actionOf(r.message);
    expect(card.sensitive).toBe(true);
    await coach.call("POST", `/v1/ai/actions/${card.actionId}/confirm`);
    const mails = t.email.to(students.Marie!.email);
    expect(mails.some((m) => /Paiement en attente/.test(m.subject))).toBe(true);
    expect(mails.find((m) => /Paiement en attente/.test(m.subject))!.text).toMatch(/\/b\//);
    // Sent emails cannot be undone.
    expect((await coach.call("POST", `/v1/ai/actions/${card.actionId}/undo`)).status).toBe(409);
  });

  it("prepares the accounting export", async () => {
    const r = await chat("Fais-moi l'export comptable de décembre");
    expect(r.message.cards[0]).toMatchObject({ type: "export" });
    const csv = await t.app.request(`/v1/payments/export?from=2026-01-01&to=2026-12-31`, { headers: { "x-dev-user-id": coach.id } });
    expect(csv.headers.get("content-type")).toMatch(/text\/csv/);
    expect(await csv.text()).toMatch(/"Date";"Élève"/);
  });
});

describe("settings, automatic mode, budget, journal", () => {
  it("runs non-sensitive actions directly in automatic mode, still asks for sensitive ones", async () => {
    await coach.call("PATCH", "/v1/ai/settings", { autoMode: true });
    const r = await chat("Ajoute des dispos lundi 9h-12h à Urban Padel pour tout le mois de février");
    expect(actionOf(r.message)).toMatchObject({ status: "executed" });
    const debt = await lessonWith(students.Léa!.id, at(-4, 15), { status: "attended", lessonStatus: "completed" });
    const r2 = await chat("Qui me doit de l'argent ? Envoie-leur un lien de paiement");
    expect(actionOf(r2.message)).toMatchObject({ status: "proposed", sensitive: true });
    expect(debt.bookingId).toBeTruthy();
    await coach.call("PATCH", "/v1/ai/settings", { autoMode: false });
  });

  it("keeps a journal of AI actions and tracks usage", async () => {
    const journal = (await coach.call("GET", "/v1/ai/actions")).body;
    expect(journal.length).toBeGreaterThan(5);
    expect(journal.map((a: { status: string }) => a.status)).toEqual(expect.arrayContaining(["executed", "undone", "cancelled", "proposed"]));
    const settings = (await coach.call("GET", "/v1/ai/settings")).body;
    expect(settings).toMatchObject({ provider: "fake", autoMode: false, monthlyBudgetCents: 1000 });
    expect(settings.usage.requests).toBeGreaterThan(10);
  });

  it("stops at the monthly budget", async () => {
    await coach.call("PATCH", "/v1/ai/settings", { monthlyBudgetCents: 0 });
    const r = await coach.call("POST", "/v1/ai/chat", { text: "Bonjour" });
    expect(r.status).toBe(402);
    await coach.call("PATCH", "/v1/ai/settings", { monthlyBudgetCents: 1000 });
  });

  it("streams the answer as server-sent events", async () => {
    const res = await t.app.request("/v1/ai/chat", {
      method: "POST",
      headers: { "x-dev-user-id": coach.id, "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify({ text: "Qui me doit de l'argent ?" }),
    });
    const text = await res.text();
    expect(text).toMatch(/event: agent\ndata: {"agent":"admin"}/);
    expect(text).toMatch(/event: card/);
    expect(text).toMatch(/event: delta/);
    expect(text).toMatch(/event: done/);
  });
});

describe("isolation", () => {
  it("another coach cannot see or confirm these actions", async () => {
    const other = await t.createUser({ coach: true });
    const mine = (await coach.call("GET", "/v1/ai/actions")).body.find((a: { status: string }) => a.status === "proposed");
    expect((await other.call("POST", `/v1/ai/actions/${mine.actionId}/confirm`)).status).toBe(404);
    expect((await other.call("GET", "/v1/ai/actions")).body).toHaveLength(0);
    expect((await other.call("GET", `/v1/ai/conversations/${mine.conversationId}`)).status).toBe(404);
  });
});
