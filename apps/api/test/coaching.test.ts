import { randomUUID } from "node:crypto";
import { DateTime } from "luxon";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestApp } from "./helpers.js";

const t = setupTestApp();
let coach: Awaited<ReturnType<typeof t.createUser>>;
let club: string;
let solo: string;
let studentId: string;
let studentEmail: string;
const lessons: string[] = [];
let categories: { id: string; name: string }[];

const ZONE = "Europe/Paris";
const daysAgo = (n: number, hour = 10) =>
  DateTime.now().setZone(ZONE).minus({ days: n }).set({ hour, minute: 0, second: 0, millisecond: 0 }).toUTC().toISO()!;

/** A lesson with this student, placed directly (past lessons cannot be booked through the API). */
async function lessonWith(student: string, startsAt: string, status = "attended", paymentStatus = "paid") {
  const [l] = await t.sql`
    insert into lessons (coach_id, center_id, session_type_id, starts_at, ends_at, status)
    values (${coach.coachId}, ${club}, ${solo}, ${startsAt}, ${new Date(Date.parse(startsAt) + 3_600_000).toISOString()}, 'completed')
    returning id`;
  await t.sql`
    insert into bookings (coach_id, lesson_id, student_id, status, payment_status, price_cents)
    values (${coach.coachId}, ${l!.id}, ${student}, ${status}, ${paymentStatus}, 4000)`;
  return l!.id as string;
}

beforeAll(async () => {
  coach = await t.createUser({ coach: true });
  club = (await coach.call("POST", "/v1/centers", { name: "Club", paymentRule: "on_site" })).body.id;
  solo = (await coach.call("POST", "/v1/session-types", { name: "Individuel", durationMinutes: 60, prices: [{ centerId: club, priceCents: 4000 }] })).body.id;
  studentEmail = `paul-${randomUUID().slice(0, 6)}@example.com`;
  const s = await coach.call("POST", "/v1/students", {
    firstName: "Paul",
    lastName: "Durand",
    email: studentEmail,
    phone: "+33 6 00 00 00 01",
    level: 3.5,
    dominantHand: "right",
    side: "backhand",
    goals: "Passer niveau 4",
  });
  expect(s.status).toBe(201);
  studentId = s.body.id;
  for (const d of [60, 45, 30, 14]) lessons.push(await lessonWith(studentId, daysAgo(d)));
  categories = (await coach.call("GET", "/v1/skill-categories")).body;
});

afterAll(() => t.close());

describe("skill categories", () => {
  it("starts with the usual padel categories", () => {
    expect(categories.map((c) => c.name)).toEqual(
      expect.arrayContaining(["Bandeja", "Víbora", "Volée", "Lob", "Sortie de vitre", "Smash", "Service", "Retour", "Placement", "Stratégie", "Physique", "Mental"]),
    );
  });

  it("adds, renames, reorders and archives", async () => {
    const add = await coach.call("POST", "/v1/skill-categories", { name: "Chiquita" });
    expect(add.status).toBe(201);
    expect((await coach.call("POST", "/v1/skill-categories", { name: "chiquita" })).status).toBe(409);
    await coach.call("PATCH", `/v1/skill-categories/${add.body.id}`, { name: "Chiquita croisée" });
    await coach.call("PUT", "/v1/skill-categories/order", [add.body.id, ...categories.map((c) => c.id)]);
    const list = (await coach.call("GET", "/v1/skill-categories")).body;
    expect(list[0].name).toBe("Chiquita croisée");
    expect((await coach.call("DELETE", `/v1/skill-categories/${add.body.id}`)).status).toBe(204);
    expect((await coach.call("GET", "/v1/skill-categories")).body.some((c: { id: string }) => c.id === add.body.id)).toBe(false);
  });
});

describe("lesson reports", () => {
  it("rates categories 1–5 with a private comment, then shares it (the student gets one email)", async () => {
    const volley = categories.find((c) => c.name === "Volée")!.id;
    const bandeja = categories.find((c) => c.name === "Bandeja")!.id;
    for (const [i, l] of lessons.entries()) {
      const r = await coach.call("PUT", `/v1/lessons/${l}/notes/${studentId}`, {
        comment: i === 0 ? "Travail privé sur la confiance" : `Séance ${i + 1}`,
        visibility: "private",
        ratings: [
          { categoryId: volley, rating: 2 + Math.min(i, 3) },
          { categoryId: bandeja, rating: 2 },
        ],
      });
      expect(r.status).toBe(200);
    }
    const before = t.email.to(studentEmail).length;
    const shared = await coach.call("PUT", `/v1/lessons/${lessons[3]}/notes/${studentId}`, {
      comment: "Super progrès à la volée, garde la raquette haute.",
      visibility: "shared",
      tipUrl: "https://example.com/exercice-volee",
      ratings: [{ categoryId: volley, rating: 5 }],
    });
    expect(shared.body.visibility).toBe("shared");
    expect(t.email.to(studentEmail).length).toBe(before + 1);
    // Saving again does not email again.
    await coach.call("PUT", `/v1/lessons/${lessons[3]}/notes/${studentId}`, { comment: "Super progrès à la volée !", visibility: "shared", ratings: [{ categoryId: volley, rating: 5 }] });
    expect(t.email.to(studentEmail).length).toBe(before + 1);
  });

  it("refuses a student who was not in the lesson, an unknown category, a rating of 6", async () => {
    const other = await coach.call("POST", "/v1/students", { firstName: "Autre" });
    expect((await coach.call("PUT", `/v1/lessons/${lessons[0]}/notes/${other.body.id}`, { comment: "x" })).status).toBe(404);
    expect((await coach.call("PUT", `/v1/lessons/${lessons[0]}/notes/${studentId}`, { ratings: [{ categoryId: randomUUID(), rating: 3 }] })).status).toBe(400);
    expect((await coach.call("PUT", `/v1/lessons/${lessons[0]}/notes/${studentId}`, { ratings: [{ categoryId: categories[0]!.id, rating: 6 }] })).status).toBe(400);
  });

  it("shows reports in the lesson detail", async () => {
    const r = await coach.call("GET", `/v1/lessons/${lessons[3]}`);
    expect(r.body.reports[0]).toMatchObject({ studentId, visibility: "shared" });
  });
});

describe("student file", () => {
  it("returns profile, history, stats and progression", async () => {
    await lessonWith(studentId, daysAgo(7), "no_show", "pending");
    const r = await coach.call("GET", `/v1/students/${studentId}`);
    expect(r.status).toBe(200);
    expect(r.body.student).toMatchObject({ firstName: "Paul", level: 3.5, side: "backhand", goals: "Passer niveau 4", hasAccount: false });
    expect(r.body.history).toHaveLength(5);
    expect(r.body.stats).toMatchObject({ lessonsDone: 4, noShows: 1, paidCents: 16000, dueCents: 4000 });
    expect(r.body.stats.cancellationRate).toBeCloseTo(0.2);
    const volley = categories.find((c) => c.name === "Volée")!.id;
    const p = r.body.progress.find((x: { categoryId: string }) => x.categoryId === volley);
    expect(p).toMatchObject({ count: 4, start: 3, current: 4 }); // 2, 3, 4, then 5 on the shared report
    expect(r.body.notes).toHaveLength(4);
  });

  it("edits the coach's assessment and archives the student", async () => {
    await coach.call("PATCH", `/v1/students/${studentId}`, { level: 4, side: "drive" });
    expect((await coach.call("GET", `/v1/students/${studentId}`)).body.student).toMatchObject({ level: 4, side: "drive" });
    const temp = await coach.call("POST", "/v1/students", { firstName: "Temp" });
    await coach.call("PATCH", `/v1/students/${temp.body.id}`, { archived: true });
    const list = (await coach.call("GET", "/v1/students")).body;
    expect(list.some((s: { id: string }) => s.id === temp.body.id)).toBe(false);
  });

  it("is invisible to another coach", async () => {
    const other = await t.createUser({ coach: true });
    expect((await other.call("GET", `/v1/students/${studentId}`)).status).toBe(404);
    expect((await other.call("PUT", `/v1/lessons/${lessons[0]}/notes/${studentId}`, { comment: "x" })).status).toBe(404);
    expect((await other.call("POST", `/v1/students/${studentId}/goals`, { title: "x" })).status).toBe(404);
    const [n] = await t.sql`select id from lesson_notes where student_id = ${studentId} limit 1`;
    // Direct SQL as the other coach, under RLS.
    const rows = await t.sql.begin(async (tx) => {
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: other.id, role: "authenticated" })}, true)`;
      await tx`set local role authenticated`;
      return tx`select id from lesson_notes where id = ${n!.id}`;
    });
    expect(rows).toHaveLength(0);
  });
});

describe("progression plan and goals", () => {
  let planId: string;
  it("plans the next sessions with categories and ticks them off", async () => {
    const volley = categories.find((c) => c.name === "Volée")!.id;
    const bandeja = categories.find((c) => c.name === "Bandeja")!.id;
    const r = await coach.call("POST", `/v1/students/${studentId}/plans`, {
      title: "Objectif niveau 4",
      sessions: [
        { title: "Séance 1 : volée", categoryIds: [volley] },
        { title: "Séance 2 : bandeja", categoryIds: [bandeja] },
        { title: "Séance 3 : match", categoryIds: [] },
      ],
    });
    expect(r.status).toBe(201);
    planId = r.body.id;
    expect(r.body.sessions.map((s: { title: string }) => s.title)).toEqual(["Séance 1 : volée", "Séance 2 : bandeja", "Séance 3 : match"]);
    const done = await coach.call("PATCH", `/v1/planned-sessions/${r.body.sessions[0].id}`, { done: true, lessonId: lessons[3] });
    expect(done.body.doneAt).toBeTruthy();
    const extra = await coach.call("POST", `/v1/plans/${planId}/sessions`, { title: "Séance 4 : lob" });
    expect(extra.body.position).toBe(4);
    expect((await coach.call("POST", `/v1/students/${studentId}/plans`, { title: "x", sessions: [{ title: "y", categoryIds: [randomUUID()] }] })).status).toBe(400);
  });

  it("sets goals with a due date and marks them achieved", async () => {
    const g = await coach.call("POST", `/v1/students/${studentId}/goals`, { title: "Gagner un tournoi P100", dueDate: "2027-06-30" });
    expect(g.status).toBe(201);
    await coach.call("POST", `/v1/students/${studentId}/goals`, { title: "Objectif privé", shared: false });
    const a = await coach.call("PATCH", `/v1/goals/${g.body.id}`, { achieved: true });
    expect(a.body.achievedAt).toBeTruthy();
    const file = await coach.call("GET", `/v1/students/${studentId}`);
    expect(file.body.goals).toHaveLength(2);
    expect(file.body.plans[0].sessions).toHaveLength(4);
  });
});

describe("student space", () => {
  it("shows only what the coach shared", async () => {
    const uid = randomUUID();
    await t.sql`insert into auth.users (id, email, email_confirmed_at) values (${uid}, ${studentEmail}, now())`;
    const link = await t.app.request("/v1/student/bookings", { headers: { "x-dev-user-id": uid } }); // links the account by email
    expect(link.status).toBe(200);
    const res = await t.app.request("/v1/student/progress", { headers: { "x-dev-user-id": uid } });
    if (res.status !== 200) console.log(await res.clone().text());
    const body = (await res.json()) as {
      notes: { comment: string }[];
      progress: { count: number }[];
      goals: { title: string }[];
      plans: { title: string }[];
    }[];
    expect(res.status).toBe(200);
    expect(body).toHaveLength(1);
    expect(body[0]!.notes.map((n) => n.comment)).toEqual(["Super progrès à la volée !"]);
    expect(JSON.stringify(body)).not.toContain("Travail privé");
    expect(JSON.stringify(body)).not.toContain("Objectif privé");
    expect(body[0]!.goals.map((g) => g.title)).toEqual(["Gagner un tournoi P100"]);
    expect(body[0]!.plans[0]!.title).toBe("Objectif niveau 4");
    expect(body[0]!.progress[0]!.count).toBe(1);
  });
});

describe("dashboard", () => {
  it("summarises money, fill rate, active and inactive students, today's lessons", async () => {
    const today = DateTime.now().setZone(ZONE).toISODate()!;
    await coach.call("POST", "/v1/availability-rules", { centerId: club, weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: "06:00", endTime: "23:00", validFrom: today });
    // Someone who stopped coming 40 days ago.
    const gone = await coach.call("POST", "/v1/students", { firstName: "Julie", lastName: "Absente", phone: "+33 6 00 00 00 09" });
    await lessonWith(gone.body.id, daysAgo(40));
    await t.sql`insert into payments (coach_id, provider, amount_cents, status, paid_at) values (${coach.coachId}, 'cash', 4000, 'succeeded', now())`;

    const r = await coach.call("GET", "/v1/dashboard");
    expect(r.status).toBe(200);
    expect(r.body.month.collectedCents).toBeGreaterThanOrEqual(4000);
    expect(r.body.fillRate.availableMinutes).toBeGreaterThan(0);
    expect(r.body.fillRate.rate).toBeGreaterThanOrEqual(0);
    expect(r.body.fillRate.rate).toBeLessThanOrEqual(1);
    expect(r.body.activeStudents).toBeGreaterThanOrEqual(1);
    const julie = r.body.inactiveStudents.find((s: { firstName: string }) => s.firstName === "Julie");
    expect(julie.daysSince).toBeGreaterThanOrEqual(39);
    expect(julie.suggestion).toContain("Julie");
    expect(r.body.inactiveStudents.some((s: { firstName: string }) => s.firstName === "Paul")).toBe(false);
    expect(Array.isArray(r.body.today)).toBe(true);
  });
});
