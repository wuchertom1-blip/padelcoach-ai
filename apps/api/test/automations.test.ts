import { randomUUID } from "node:crypto";
import { DateTime } from "luxon";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runAutomations } from "../src/services/automations.js";
import { setupTestApp } from "./helpers.js";

/** Automation engine (trigger → condition → action), custom agents in the chat and on WhatsApp. */
const t = setupTestApp();
const ZONE = "Europe/Paris";
let coach: Awaited<ReturnType<typeof t.createUser>>;
let club: string;
let solo: string;
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

async function student(firstName: string, opts: { phone?: string; whatsapp?: boolean } = {}) {
  const r = await coach.call("POST", "/v1/students", {
    firstName,
    lastName: "Test",
    email: `${firstName.normalize("NFD").replace(/[^a-zA-Z]/g, "").toLowerCase()}-${randomUUID().slice(0, 6)}@example.com`,
    ...(opts.phone ? { phone: opts.phone } : {}),
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  if (opts.whatsapp) await t.sql`update coach_students set whatsapp_consent_at = now() where student_id = ${r.body.id}`;
  return r.body.id as string;
}

/** A past lesson for this student, ended `endedHoursAgo` hours ago. */
let slot = 0;
async function pastLesson(studentId: string, endedHoursAgo: number) {
  // Lessons never overlap (exclusion constraint): each one is moved a little earlier.
  const ends = new Date(Date.parse(hoursAgo(endedHoursAgo)) - ++slot * 65 * 60_000).toISOString();
  const [l] = await t.sql`
    insert into lessons (coach_id, center_id, session_type_id, starts_at, ends_at, status)
    values (${coach.coachId}, ${club}, ${solo}, ${new Date(Date.parse(ends) - 3_600_000).toISOString()}, ${ends}, 'completed') returning id`;
  await t.sql`
    insert into bookings (coach_id, lesson_id, student_id, status, payment_status, price_cents)
    values (${coach.coachId}, ${l!.id}, ${studentId}, 'attended', 'paid', 4000)`;
  return l!.id as string;
}

const run = () => runAutomations(t.deps, new Date(), coach.coachId);
const mailsTo = async (studentId: string) => {
  const [s] = await t.sql`select email from students where id = ${studentId}`;
  return t.email.outbox.filter((m) => m.to === s!.email);
};

beforeAll(async () => {
  coach = await t.createUser({ coach: true });
  club = (await coach.call("POST", "/v1/centers", { name: "Padel Club Lyon", paymentRule: "on_site", courtMode: "club_provided" })).body.id;
  solo = (await coach.call("POST", "/v1/session-types", { name: "Individuel", durationMinutes: 60, prices: [{ centerId: club, priceCents: 4000 }] })).body.id;
});

afterAll(() => t.close());

describe("automations", () => {
  it("validates input and creates from a template", async () => {
    const tpl = (await coach.call("GET", "/v1/automations/templates")).body;
    expect(tpl.automations.map((a: any) => a.templateKey)).toContain("inactive_30");
    expect((await coach.call("POST", "/v1/automations", { templateKey: "nope" })).status).toBe(400);
    expect((await coach.call("POST", "/v1/automations", { name: "x", trigger: { type: "weekly", weekday: 9, time: "18:00" }, action: { type: "weekly_recap" } })).status).toBe(400);
  });

  it("post-lesson report: only students with a shared note, once", async () => {
    const a = await coach.call("POST", "/v1/automations", { templateKey: "post_lesson_report" });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body.triggerLabel).toBe("2 h après la fin d'un cours");
    const lea = await student("Léa");
    const tom = await student("Tom");
    const l1 = await pastLesson(lea, 3);
    await pastLesson(tom, 3);
    await coach.call("PUT", `/v1/lessons/${l1}/notes/${lea}`, { comment: "Super séance sur la bandeja", visibility: "shared", ratings: [] });
    const before = (await mailsTo(lea)).length;
    await run();
    const lm = (await mailsTo(lea)).slice(before);
    expect(lm.filter((m) => /compte rendu du cours/.test(m.text))).toHaveLength(1);
    expect((await mailsTo(tom)).filter((m) => /compte rendu du cours/.test(m.text))).toHaveLength(0);
    await run();
    expect((await mailsTo(lea)).filter((m) => /compte rendu du cours/.test(m.text))).toHaveLength(1);
    await coach.call("PATCH", `/v1/automations/${a.body.id}`, { enabled: false });
  });

  it("inactive students: proposed to the coach, sent once approved (WhatsApp template when agreed)", async () => {
    await coach.call("POST", "/v1/whatsapp/connect", { mode: "sandbox" });
    await coach.call("POST", "/v1/automations", { templateKey: "inactive_30" });
    const paul = await student("Paul", { phone: "06 22 33 44 55", whatsapp: true });
    await pastLesson(paul, 24 * 40);
    const r = await run();
    expect(r.proposed).toBeGreaterThanOrEqual(1);
    const runs = (await coach.call("GET", "/v1/automation-runs")).body;
    const mine = runs.find((x: any) => x.studentName === "Paul Test" && x.status === "proposed");
    expect(mine.preview).toMatch(/^Salut Paul, ça fait un moment/);
    expect(mine.preview).toContain("/c/");
    expect(t.messaging.to("33622334455")).toHaveLength(0);
    const ok = await coach.call("POST", `/v1/automation-runs/${mine.id}/approve`, {});
    expect(ok.body, JSON.stringify(ok.body)).toMatchObject({ status: "done", channel: "whatsapp" });
    const sent = t.messaging.to("33622334455");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.content).toMatchObject({ type: "template", name: "message_du_coach" });
    expect((await coach.call("POST", `/v1/automation-runs/${mine.id}/approve`, {})).status).toBe(409);
    await run();
    expect(t.messaging.to("33622334455")).toHaveLength(1);
  });

  it("review request after the 3rd lesson, with the coach's review link", async () => {
    await coach.call("PATCH", "/v1/coach/review-url", { reviewUrl: "https://g.page/r/padel-max/review" });
    await coach.call("POST", "/v1/automations", { templateKey: "review_after_3" });
    const emma = await student("Emma");
    await pastLesson(emma, 24 * 10);
    await pastLesson(emma, 24 * 5);
    await run();
    expect((await mailsTo(emma)).filter((m) => m.text.includes("g.page"))).toHaveLength(0);
    await pastLesson(emma, 4);
    await run();
    const reviews = (await mailsTo(emma)).filter((m) => m.text.includes("https://g.page/r/padel-max/review"));
    expect(reviews).toHaveLength(1);
    expect(reviews[0]!.text).toMatch(/Merci pour ces 3 cours Emma/);
  });

  it("weekly recap for the coach at the chosen time only", async () => {
    const local = DateTime.now().setZone(ZONE);
    const other = (local.weekday % 7) + 1;
    await coach.call("POST", "/v1/automations", { templateKey: "weekly_recap", trigger: { type: "weekly", weekday: other, time: "00:00" } });
    const recaps = () => t.email.outbox.filter((m) => m.subject === "Récap de la semaine");
    await run();
    expect(recaps()).toHaveLength(0);
    await coach.call("POST", "/v1/automations", { templateKey: "weekly_recap", trigger: { type: "weekly", weekday: local.weekday, time: local.minus({ minutes: 1 }).toFormat("HH:mm") } });
    await run();
    expect(recaps()).toHaveLength(1);
    expect(recaps()[0]!.text).toMatch(/^Ta semaine : \d+ cours/);
  });

  it("is edited from the chat: created after validation, then paused", async () => {
    const m = (await coach.call("POST", "/v1/ai/chat", { text: "Demande automatiquement un avis à mes élèves après leur 3e cours" })).body.message;
    expect(m.agent, JSON.stringify(m)).toBe("automation");
    expect(m.cards.length, JSON.stringify(m)).toBeGreaterThan(0);
    const card = m.cards.find((c: any) => c.type === "action");
    expect(card.summary).toBe("Créer l'automatisation « Demande d'avis après le 3e cours »");
    expect(card.sensitive).toBe(true); // writes to students without approval
    const before = (await coach.call("GET", "/v1/automations")).body.length;
    await coach.call("POST", `/v1/ai/actions/${card.actionId}/confirm`);
    expect((await coach.call("GET", "/v1/automations")).body).toHaveLength(before + 1);
    const p = (await coach.call("POST", "/v1/ai/chat", { text: "Mets en pause l'automatisation du récap" })).body.message;
    // Two weekly recaps exist: the agent asks which one instead of guessing.
    expect(p.text).toMatch(/Plusieurs automatisations : Récap de la semaine, Récap de la semaine/);
  });
});

describe("custom agents", () => {
  it("refuses tools that do not fit the channel", async () => {
    expect((await coach.call("POST", "/v1/agents", { name: "X", tools: ["send_payment_links"], channels: ["whatsapp"] })).status).toBe(400);
    expect((await coach.call("POST", "/v1/agents", { name: "X", tools: [], channels: ["app", "whatsapp"] })).status).toBe(400);
  });

  it("a coach-made agent in the app chat only uses its own tools", async () => {
    const a = await coach.call("POST", "/v1/agents", { templateKey: "secretary" });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    const ok = (await coach.call("POST", "/v1/ai/chat", { text: "Qui me doit de l'argent ?", customAgentId: a.body.id })).body.message;
    expect(ok.agent).toBe("custom");
    expect(ok.cards.some((c: any) => c.type === "payments")).toBe(true);
    const req = t.llm.requests.at(-1)!;
    expect(req.system).toContain("Secrétaire paiements");
    expect(req.tools.map((x) => x.name).sort()).toEqual(["export_accounting", "list_unpaid", "mark_paid", "send_payment_links"]);
    const no = (await coach.call("POST", "/v1/ai/chat", { text: "Ajoute des dispos mardi 18h-21h à Padel Club Lyon", customAgentId: a.body.id })).body.message;
    expect(no.cards.filter((c: any) => c.type === "action")).toHaveLength(0);
    await coach.call("PATCH", `/v1/agents/${a.body.id}`, { enabled: false });
    expect((await coach.call("POST", "/v1/ai/chat", { text: "Qui me doit ?", customAgentId: a.body.id })).status).toBe(404);
  });

  it("the WhatsApp agent's tone and rules reach the student agent; one per channel", async () => {
    const first = await coach.call("POST", "/v1/agents", { templateKey: "booking_assistant", address: "vous", instructions: "Rappelez que le parking est gratuit." });
    expect(first.status).toBe(201);
    const second = await coach.call("POST", "/v1/agents", { templateKey: "booking_assistant", name: "Assistant 2", instructions: "Signe « Max »." });
    const list = (await coach.call("GET", "/v1/agents")).body;
    expect(list.find((x: any) => x.id === first.body.id).enabled).toBe(false);
    expect(list.find((x: any) => x.id === second.body.id).enabled).toBe(true);
    const r = await coach.call("POST", "/v1/whatsapp/sandbox/inbound", { from: "33677889900", name: "Zoé", text: "Le parking est payant ?" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const req = t.llm.requests.filter((x) => x.tools.some((tool) => tool.name === "find_openings")).at(-1)!;
    expect(req.context).toContain("Signe « Max »");
    expect(req.tools.map((x) => x.name)).not.toContain("send_payment_links");
  });
});
