import { formatEuros } from "@padelcoach/core";
import { AUTOMATION_TOOLS } from "./automation-tools.js";
import { COMMUNICATION_TOOLS } from "./communication-tools.js";
import { DateTime } from "luxon";
import { z } from "zod";
import {
  type Card,
  type ReadTool,
  type Tool,
  ToolError,
  type WriteTool,
  dayRange,
  findCenter,
  findStudent,
  fmtDate,
  fmtDay,
  fmtWhen,
  localToIso,
  norm,
} from "./context.js";

/**
 * Agent tools. Reads go through RLS as the user; writes are prepared (names resolved, summary
 * written) and only run through the API's own endpoints, with the user's credentials, once confirmed.
 */

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format AAAA-MM-JJ");
const hhmm = z.string().regex(/^\d{2}:\d{2}$/, "Format HH:MM");
/** "18:00" → "18h", "18:30" → "18h30" */
const hm = (t: string) => t.replace(/^0?(\d+):(\d{2})$/, (_, h: string, m: string) => `${h}h${m === "00" ? "" : m}`);
const DAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];

const read = <S extends z.ZodType>(t: Omit<ReadTool<S>, "kind">): ReadTool => ({ kind: "read", ...t }) as unknown as ReadTool;
const write = <S extends z.ZodType>(t: Omit<WriteTool<S>, "kind">): WriteTool => ({ kind: "write", ...t }) as unknown as WriteTool;

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------
async function lessonsBetween(ctx: Parameters<ReadTool["run"]>[0], fromIso: string, toIso: string) {
  return ctx.db((tx) => tx`
    select l.id, l.starts_at, l.ends_at, l.status, l.court_status, ce.id as center_id, ce.name as center_name, ce.color,
           st.name as session_name,
           coalesce(json_agg(json_build_object('studentId', s.id, 'name', s.first_name || ' ' || s.last_name))
                    filter (where b.id is not null and b.status <> 'cancelled'), '[]') as students
    from lessons l join centers ce on ce.id = l.center_id join session_types st on st.id = l.session_type_id
    left join bookings b on b.lesson_id = l.id left join students s on s.id = b.student_id
    where l.coach_id = ${ctx.coachId} and l.status <> 'cancelled' and l.starts_at < ${toIso} and l.ends_at > ${fromIso}
    group by l.id, ce.id, st.name order by l.starts_at limit 200`);
}

type LessonRow = Awaited<ReturnType<typeof lessonsBetween>>[number];

const lessonTitle = (l: LessonRow) => {
  const names = (l.students as { name: string }[]).map((s) => s.name);
  return names.length ? `${l.sessionName as string} · ${names.join(", ")}` : (l.sessionName as string);
};

/** The lesson the coach means: a day, optionally a time and a student. */
async function findLesson(ctx: Parameters<ReadTool["run"]>[0], ref: { student?: string | null; date: string; time?: string | null }) {
  const range = dayRange(ref.date, ref.date, ctx.zone);
  let rows: LessonRow[] = [...(await lessonsBetween(ctx, range.from, range.to))];
  let who = "";
  if (ref.student) {
    const s = await findStudent(ctx, ref.student);
    who = ` de ${s.firstName}`;
    rows = rows.filter((l) => (l.students as { studentId: string }[]).some((x) => x.studentId === s.id));
  }
  if (ref.time) rows = rows.filter((l) => DateTime.fromJSDate(l.startsAt as Date, { zone: ctx.zone }).toFormat("HH:mm") === ref.time);
  if (rows.length === 0) throw new ToolError(`Aucun cours${who} le ${fmtDay(range.from, ctx.zone)}${ref.time ? ` à ${ref.time}` : ""}.`);
  if (rows.length > 1) {
    throw new ToolError(
      `Plusieurs cours${who} ce jour-là : ${rows.map((l) => `${DateTime.fromJSDate(l.startsAt as Date, { zone: ctx.zone }).toFormat("HH'h'mm")} (${lessonTitle(l)})`).join(", ")}. Lequel ?`,
    );
  }
  return rows[0]!;
}

const agendaCard = (title: string, rows: LessonRow[], zone: string): Card => ({
  type: "agenda",
  title,
  items: rows.map((l) => ({
    id: l.id as string,
    startsAt: (l.startsAt as Date).toISOString(),
    endsAt: (l.endsAt as Date).toISOString(),
    title: lessonTitle(l),
    subtitle: `${l.centerName as string}${l.courtStatus === "to_book" ? " · terrain à réserver" : ""}`,
    color: (l.color as string) ?? null,
  })),
});

const listLessons = read({
  name: "list_lessons",
  agent: "planning",
  description: "Liste les cours du coach entre deux dates (incluses), avec les élèves inscrits. Sert aussi à retrouver un cours avant de le déplacer.",
  schema: z.object({ from: ymd.describe("Premier jour, AAAA-MM-JJ"), to: ymd.describe("Dernier jour, AAAA-MM-JJ") }),
  async run(ctx, input) {
    const r = dayRange(input.from, input.to, ctx.zone);
    const rows = await lessonsBetween(ctx, r.from, r.to);
    const title = input.from === input.to ? `Cours du ${fmtDay(r.from, ctx.zone)}` : `Cours du ${fmtDate(input.from, ctx.zone)} au ${fmtDate(input.to, ctx.zone)}`;
    return {
      data: {
        lessons: rows.map((l) => ({
          when: fmtWhen((l.startsAt as Date).toISOString(), ctx.zone),
          center: l.centerName,
          session: l.sessionName,
          students: (l.students as { name: string }[]).map((s) => s.name),
          courtStatus: l.courtStatus,
        })),
      },
      cards: [agendaCard(title, rows, ctx.zone)],
    };
  },
});

const listFreeSlots = read({
  name: "list_free_slots",
  agent: "planning",
  description: "Créneaux libres réservables entre deux dates pour un type de séance (par défaut le premier) et un centre (par défaut tous).",
  schema: z.object({
    from: ymd,
    to: ymd,
    sessionType: z.string().nullable().optional().describe("Nom du type de séance, ex. « Cours individuel »"),
    center: z.string().nullable().optional(),
  }),
  async run(ctx, input) {
    const types = await ctx.api<{ id: string; name: string; archivedAt: string | null }[]>("GET", "/v1/session-types");
    const active = types.filter((t) => !t.archivedAt);
    const st = input.sessionType ? active.find((t) => norm(t.name).includes(norm(input.sessionType!))) : active[0];
    if (!st) throw new ToolError(`Type de séance inconnu. Disponibles : ${active.map((t) => t.name).join(", ")}.`);
    const center = input.center ? await findCenter(ctx, input.center) : null;
    const r = dayRange(input.from, input.to, ctx.zone);
    const qs = new URLSearchParams({ from: r.from, to: r.to, sessionTypeId: st.id, ...(center ? { centerId: center.id as string } : {}) });
    const slots = await ctx.api<{ startsAt: string; endsAt: string; centerId: string }[]>("GET", `/v1/slots?${qs}`);
    const centers = await ctx.api<{ id: string; name: string; color: string }[]>("GET", "/v1/centers");
    const name = (id: string) => centers.find((x) => x.id === id);
    const first = slots.slice(0, 20);
    return {
      data: { sessionType: st.name, count: slots.length, slots: first.map((s) => ({ when: fmtWhen(s.startsAt, ctx.zone), center: name(s.centerId)?.name })) },
      cards: [
        {
          type: "agenda",
          title: `Créneaux libres · ${st.name}`,
          items: first.map((s, i) => ({ id: `slot-${i}`, startsAt: s.startsAt, endsAt: s.endsAt, title: "Libre", subtitle: name(s.centerId)?.name ?? "", color: name(s.centerId)?.color ?? null })),
        },
      ],
    };
  },
});

const createAvailability = write({
  name: "create_availability",
  agent: "planning",
  sensitive: false,
  description:
    "Ajoute des disponibilités récurrentes : certains jours de la semaine, une plage horaire, dans un centre, entre deux dates. Jours : 1 = lundi … 7 = dimanche.",
  schema: z.object({
    center: z.string().describe("Nom du centre"),
    weekdays: z.array(z.number().int().min(1).max(7)).min(1),
    startTime: hhmm,
    endTime: hhmm,
    from: ymd.describe("Premier jour concerné"),
    to: ymd.nullable().describe("Dernier jour concerné, null = sans fin"),
  }),
  async prepare(ctx, input) {
    if (input.endTime <= input.startTime) throw new ToolError("L'heure de fin doit être après l'heure de début.");
    const center = await findCenter(ctx, input.center);
    const days = [...new Set(input.weekdays)].sort().map((d) => DAYS[d - 1]!);
    const period = input.to ? `du ${fmtDate(input.from, ctx.zone)} au ${fmtDate(input.to, ctx.zone)}` : `à partir du ${fmtDate(input.from, ctx.zone)}`;
    return {
      summary: `Ajouter des dispos ${days.join(" et ")} ${hm(input.startTime)}-${hm(input.endTime)} à ${center.name as string}`,
      details: [
        { label: "Centre", value: center.name as string },
        { label: "Jours", value: days.join(", ") },
        { label: "Horaires", value: `${input.startTime} – ${input.endTime}` },
        { label: "Période", value: period },
      ],
      plan: { centerId: center.id, weekdays: [...new Set(input.weekdays)].sort(), startTime: input.startTime, endTime: input.endTime, validFrom: input.from, validUntil: input.to },
    };
  },
  async execute(ctx, plan) {
    const rule = await ctx.api<{ id: string }>("POST", "/v1/availability-rules", plan);
    return { result: { ruleId: rule.id }, undo: { ruleId: rule.id } };
  },
  async undo(ctx, undo) {
    await ctx.api("DELETE", `/v1/availability-rules/${undo.ruleId}`);
  },
});

const moveLesson = write({
  name: "move_lesson",
  agent: "planning",
  sensitive: false,
  description:
    "Déplace un cours à un autre jour et/ou une autre heure. Le cours est retrouvé par sa date, et l'élève ou l'heure s'il y en a plusieurs ce jour-là. notify = prévenir les élèves inscrits par email.",
  schema: z.object({
    student: z.string().nullable().optional().describe("Prénom ou nom d'un élève inscrit"),
    date: ymd.describe("Jour actuel du cours"),
    time: hhmm.nullable().optional().describe("Heure actuelle, si plusieurs cours ce jour-là"),
    newDate: ymd,
    newTime: hhmm.nullable().optional().describe("Nouvelle heure ; null = même heure"),
    notify: z.boolean().describe("Prévenir les élèves par email"),
  }),
  async prepare(ctx, input) {
    const l = await findLesson(ctx, { student: input.student, date: input.date, time: input.time });
    const start = DateTime.fromJSDate(l.startsAt as Date, { zone: ctx.zone });
    const newStart = localToIso(input.newDate, input.newTime ?? start.toFormat("HH:mm"), ctx.zone);
    const students = (l.students as { name: string }[]).map((s) => s.name);
    // Check before showing the card: a move that clashes is refused now, not after the coach says yes.
    const check = await ctx.api<{ conflicts: { reason: string; startsAt: string; sessionName: string; centerName: string }[] }>(
      "POST",
      `/v1/lessons/${l.id as string}/check-move`,
      { startsAt: newStart },
    );
    if (check.conflicts.length > 0) {
      const clash = check.conflicts
        .map((x) => `${x.sessionName} à ${x.centerName}, ${fmtWhen(new Date(x.startsAt).toISOString(), ctx.zone)}${x.reason === "travel" ? " (pas le temps de trajet)" : ""}`)
        .join(" ; ");
      throw new ToolError(`Impossible de déplacer ce cours au ${fmtWhen(newStart, ctx.zone)} : conflit avec ${clash}. Propose un autre horaire.`);
    }
    const group = students.length > 1;
    return {
      summary: `Déplacer ${lessonTitle(l)} au ${fmtWhen(newStart, ctx.zone)}${input.notify && students.length ? " et prévenir par email" : ""}`,
      details: [
        { label: "Cours", value: `${l.sessionName as string} · ${l.centerName as string}` },
        { label: "Avant", value: fmtWhen((l.startsAt as Date).toISOString(), ctx.zone) },
        { label: "Après", value: fmtWhen(newStart, ctx.zone) },
        { label: "Élèves", value: students.join(", ") || "aucun" },
        ...(group ? [{ label: "Attention", value: `cours collectif : les ${students.length} élèves sont déplacés` }] : []),
        { label: "Prévenir", value: input.notify ? "oui, par email" : "non" },
      ],
      plan: { lessonId: l.id, startsAt: newStart, previousStartsAt: (l.startsAt as Date).toISOString(), notify: input.notify && students.length > 0 },
    };
  },
  async execute(ctx, plan) {
    const res = await ctx.api<{ notified?: number }>("PATCH", `/v1/lessons/${plan.lessonId}`, { startsAt: plan.startsAt, notifyStudents: plan.notify });
    return { result: { notified: res.notified ?? 0 }, undo: { lessonId: plan.lessonId, startsAt: plan.previousStartsAt } };
  },
  async undo(ctx, undo) {
    await ctx.api("PATCH", `/v1/lessons/${undo.lessonId}`, { startsAt: undo.startsAt });
  },
});

const bookCourt = write({
  name: "book_court",
  agent: "planning",
  sensitive: false,
  description:
    "Marque le terrain d'un cours comme réservé, une fois la réservation faite auprès du centre (Playtomic ou téléphone). Donne aussi le contact du centre.",
  schema: z.object({ student: z.string().nullable().optional(), date: ymd, time: hhmm.nullable().optional() }),
  async prepare(ctx, input) {
    const l = await findLesson(ctx, input);
    const center = await findCenter(ctx, l.centerId as string);
    const contact = [center.bookingPlatform === "playtomic" ? "Playtomic" : null, center.contactPhone, center.contactEmail].filter(Boolean).join(" · ");
    return {
      summary: `Noter le terrain comme réservé pour ${lessonTitle(l)} (${fmtWhen((l.startsAt as Date).toISOString(), ctx.zone)})`,
      details: [
        { label: "Centre", value: center.name as string },
        { label: "Réserver via", value: contact || "contact du centre non renseigné" },
      ],
      plan: { lessonId: l.id, previous: l.courtStatus },
    };
  },
  async execute(ctx, plan) {
    await ctx.api("PATCH", `/v1/lessons/${plan.lessonId}`, { courtStatus: "booked" });
    return { result: {}, undo: { lessonId: plan.lessonId, courtStatus: plan.previous } };
  },
  async undo(ctx, undo) {
    await ctx.api("PATCH", `/v1/lessons/${undo.lessonId}`, { courtStatus: undo.courtStatus });
  },
});

// ---------------------------------------------------------------------------
// Coaching
// ---------------------------------------------------------------------------
const getStudentHistory = read({
  name: "get_student_history",
  agent: "coach",
  description:
    "Fiche d'un élève : nombre de cours (depuis une date si donnée), assiduité, ce qui a été travaillé (comptes rendus), moyennes par catégorie, objectifs et plans.",
  schema: z.object({ student: z.string(), since: ymd.nullable().optional().describe("Compter depuis ce jour") }),
  async run(ctx, input) {
    const s = await findStudent(ctx, input.student);
    const file = await ctx.api<any>("GET", `/v1/students/${s.id}`);
    const sinceIso = input.since ? dayRange(input.since, input.since, ctx.zone).from : null;
    const past = (file.history as any[]).filter(
      (h) => ["attended", "booked"].includes(h.status) && h.lessonStatus !== "cancelled" && h.startsAt <= new Date().toISOString() && (!sinceIso || h.startsAt >= sinceIso),
    );
    const notes = (file.notes as any[]).filter((n) => !sinceIso || n.startsAt >= sinceIso);
    const catName = new Map((file.categories as any[]).map((c) => [c.id, c.name]));
    const top = (file.progress as any[])
      .filter((p) => p.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 5)
      .map((p) => ({ name: catName.get(p.categoryId) as string, average: Math.round(p.current * 10) / 10 }));
    const recentWork = notes.slice(0, 5).map((n) => ({ date: (n.startsAt as string).slice(0, 10), worked: String(n.comment).slice(0, 240) }));
    // Lessons per month, last 6 months, for the chart.
    const months: { label: string; value: number }[] = [];
    for (let i = 5; i >= 0; i--) {
      const m = DateTime.now().setZone(ctx.zone).minus({ months: i }).startOf("month");
      const n = (file.history as any[]).filter(
        (h) => ["attended", "booked"].includes(h.status) && h.startsAt >= m.toISO()! && h.startsAt < m.plus({ months: 1 }).toISO()! && h.startsAt <= new Date().toISOString(),
      ).length;
      months.push({ label: m.setLocale("fr").toFormat("LLL"), value: n });
    }
    const name = `${s.firstName} ${s.lastName}`.trim();
    return {
      data: {
        student: name,
        level: file.student.level,
        since: input.since ?? null,
        sinceLabel: input.since ? fmtDate(input.since, ctx.zone) : null,
        lessonCount: past.length,
        noShows: (file.history as any[]).filter((h) => h.status === "no_show" && (!sinceIso || h.startsAt >= sinceIso)).length,
        topCategories: top,
        recentWork,
        goals: (file.goals as any[]).filter((g) => !g.achievedAt).map((g) => g.title),
        plans: (file.plans as any[]).filter((p) => !p.archivedAt).map((p) => p.title),
        // Private notes stay out of the model unless the coach allows it in the settings.
        privateNotes: ctx.sharePrivateNotes ? file.student.privateNotes : undefined,
      },
      cards: [
        {
          type: "student",
          studentId: s.id,
          name,
          level: file.student.level,
          lessonCount: past.length,
          lastLessonAt: past[0]?.startsAt ?? null,
          topCategories: top,
          recentWork: recentWork.slice(0, 3),
        },
        { type: "chart", title: "Cours par mois", unit: "cours", points: months },
      ],
    };
  },
});

const addLessonNote = write({
  name: "add_lesson_note",
  agent: "coach",
  sensitive: false,
  description:
    "Écrit le compte rendu d'un cours pour un élève : ce qui a été travaillé et ce qu'il doit travailler, avec des notes de 1 à 5 par catégorie si le coach en donne. Sans date, c'est le dernier cours passé de l'élève. shared = visible par l'élève (il reçoit un email).",
  schema: z.object({
    student: z.string(),
    date: ymd.nullable().optional(),
    worked: z.string().describe("Ce qui a été travaillé"),
    toImprove: z.string().describe("Ce que l'élève doit travailler"),
    shared: z.boolean().optional().describe("Partager avec l'élève (défaut : non)"),
    ratings: z.array(z.object({ category: z.string(), rating: z.number().int().min(1).max(5) })).optional(),
  }),
  async prepare(ctx, input) {
    const s = await findStudent(ctx, input.student);
    const lesson = await ctx.db(async (tx) => {
      const [row] = await tx`
        select l.id, l.starts_at, st.name as session_name from bookings b join lessons l on l.id = b.lesson_id
        join session_types st on st.id = l.session_type_id
        where b.coach_id = ${ctx.coachId} and b.student_id = ${s.id} and b.status <> 'cancelled' and l.status <> 'cancelled'
          and ${input.date ? tx`l.starts_at between ${dayRange(input.date, input.date, ctx.zone).from} and ${dayRange(input.date, input.date, ctx.zone).to}` : tx`l.starts_at <= now() + interval '2 hours'`}
        order by l.starts_at desc limit 1`;
      return row;
    });
    if (!lesson) throw new ToolError(`Aucun cours de ${s.firstName}${input.date ? ` le ${fmtDate(input.date, ctx.zone)}` : " récemment"}.`);
    const cats = await ctx.api<{ id: string; name: string }[]>("GET", "/v1/skill-categories");
    const ratings = (input.ratings ?? []).map((r) => {
      const cat = cats.find((c) => norm(c.name) === norm(r.category)) ?? cats.find((c) => norm(c.name).includes(norm(r.category)));
      if (!cat) throw new ToolError(`Catégorie « ${r.category} » inconnue. Catégories : ${cats.map((c) => c.name).join(", ")}.`);
      return { categoryId: cat.id, name: cat.name, rating: r.rating };
    });
    const comment = [input.worked && `Travaillé : ${input.worked}`, input.toImprove && `À travailler : ${input.toImprove}`].filter(Boolean).join("\n");
    const when = fmtWhen((lesson.startsAt as Date).toISOString(), ctx.zone);
    return {
      summary: `Compte rendu du cours de ${s.firstName} (${when})${input.shared ? ", partagé avec l'élève" : ""}`,
      details: [
        { label: "Cours", value: `${lesson.sessionName as string} · ${when}` },
        { label: "Travaillé", value: input.worked || "—" },
        { label: "À travailler", value: input.toImprove || "—" },
        ...(ratings.length ? [{ label: "Notes", value: ratings.map((r) => `${r.name} ${r.rating}/5`).join(", ") }] : []),
        { label: "Visible par l'élève", value: input.shared ? "oui (email)" : "non" },
      ],
      plan: {
        lessonId: lesson.id,
        studentId: s.id,
        note: { comment, visibility: input.shared ? "shared" : "private", tipUrl: null, ratings: ratings.map(({ categoryId, rating }) => ({ categoryId, rating })) },
      },
    };
  },
  async execute(ctx, plan) {
    const previous = await ctx.db(async (tx) => {
      const [n] = await tx`
        select n.comment, n.visibility, n.tip_url,
               coalesce(json_agg(json_build_object('categoryId', r.category_id, 'rating', r.rating)) filter (where r.note_id is not null), '[]') as ratings
        from lesson_notes n left join lesson_note_ratings r on r.note_id = n.id
        where n.lesson_id = ${plan.lessonId} and n.student_id = ${plan.studentId} group by n.id`;
      return n ?? null;
    });
    const note = await ctx.api<{ id: string }>("PUT", `/v1/lessons/${plan.lessonId}/notes/${plan.studentId}`, plan.note);
    return {
      result: { noteId: note.id },
      undo: {
        lessonId: plan.lessonId,
        studentId: plan.studentId,
        previous: previous ? { comment: previous.comment, visibility: previous.visibility, tipUrl: previous.tipUrl, ratings: previous.ratings } : null,
      },
    };
  },
  async undo(ctx, undo) {
    if (undo.previous) await ctx.api("PUT", `/v1/lessons/${undo.lessonId}/notes/${undo.studentId}`, undo.previous);
    else await ctx.api("DELETE", `/v1/lessons/${undo.lessonId}/notes/${undo.studentId}`);
  },
});

const createTrainingPlan = write({
  name: "create_training_plan",
  agent: "coach",
  sensitive: false,
  description:
    "Crée un plan de progression pour un élève : une liste ordonnée de séances (titre court et catégories travaillées), et l'objectif s'il est donné. Adapte les séances au niveau et à l'historique de l'élève (lis sa fiche avant).",
  schema: z.object({
    student: z.string(),
    title: z.string().min(1).max(120),
    goal: z.string().max(200).nullable().optional(),
    sessions: z
      .array(z.object({ title: z.string().min(1).max(120), categories: z.array(z.string()).optional() }))
      .min(1)
      .max(30),
    shared: z.boolean().optional().describe("Visible par l'élève (défaut : oui)"),
  }),
  async prepare(ctx, input) {
    const s = await findStudent(ctx, input.student);
    const cats = await ctx.api<{ id: string; name: string }[]>("GET", "/v1/skill-categories");
    const sessions = input.sessions.map((x) => ({
      title: x.title,
      categoryIds: (x.categories ?? [])
        .map((name) => cats.find((c) => norm(c.name) === norm(name))?.id)
        .filter((id): id is string => Boolean(id)),
    }));
    return {
      summary: `Créer le plan « ${input.title} » pour ${s.firstName} (${sessions.length} séances)`,
      details: [
        ...(input.goal ? [{ label: "Objectif", value: input.goal }] : []),
        ...sessions.map((x, i) => ({ label: `Séance ${i + 1}`, value: x.title })),
      ],
      plan: { studentId: s.id, plan: { title: input.title, shared: input.shared ?? true, sessions }, goal: input.goal ?? null },
    };
  },
  async execute(ctx, plan) {
    const created = await ctx.api<{ id: string }>("POST", `/v1/students/${plan.studentId}/plans`, plan.plan);
    let goalId: string | null = null;
    if (plan.goal) goalId = (await ctx.api<{ id: string }>("POST", `/v1/students/${plan.studentId}/goals`, { title: plan.goal, shared: plan.plan.shared })).id;
    return { result: { planId: created.id, goalId }, undo: { planId: created.id, goalId } };
  },
  async undo(ctx, undo) {
    await ctx.api("PATCH", `/v1/plans/${undo.planId}`, { archived: true });
    if (undo.goalId) await ctx.api("DELETE", `/v1/goals/${undo.goalId}`);
  },
});

const sendTip = write({
  name: "send_tip",
  agent: "coach",
  sensitive: true,
  description: "Envoie un conseil ou un exercice à un élève par email. Écris le message comme le coach, en le tutoyant, court et concret.",
  schema: z.object({ student: z.string(), text: z.string().min(1).max(2000) }),
  async prepare(ctx, input) {
    const s = await findStudent(ctx, input.student);
    if (!s.email) throw new ToolError(`${s.firstName} n'a pas d'email.`);
    return {
      summary: `Envoyer un conseil à ${s.firstName} par email`,
      details: [
        { label: "À", value: `${s.firstName} ${s.lastName}`.trim() },
        { label: "Message", value: input.text },
      ],
      plan: { studentId: s.id, text: input.text },
    };
  },
  async execute(ctx, plan) {
    const r = await ctx.api<{ sent: boolean }>("POST", `/v1/students/${plan.studentId}/messages`, { text: plan.text });
    return { result: r, undo: null };
  },
});

// ---------------------------------------------------------------------------
// Admin & payments
// ---------------------------------------------------------------------------
interface DueRow {
  bookingId: string;
  priceCents: number;
  firstName: string;
  lastName: string;
  studentId: string;
  startsAt: string;
  sessionName: string;
  centerName: string;
}

const listUnpaid = read({
  name: "list_unpaid",
  agent: "admin",
  description: "Liste ce que les élèves doivent encore (cours passés non payés, absences, annulations tardives), avec les identifiants de réservation.",
  schema: z.object({ student: z.string().nullable().optional() }),
  async run(ctx, input) {
    let rows = await ctx.api<DueRow[]>("GET", "/v1/payments/due");
    if (input.student) {
      const s = await findStudent(ctx, input.student);
      rows = rows.filter((r) => r.studentId === s.id);
    }
    const total = rows.reduce((s, r) => s + r.priceCents, 0);
    const items = rows.map((r) => ({
      bookingId: r.bookingId,
      studentName: `${r.firstName} ${r.lastName}`.trim(),
      amountCents: r.priceCents,
      startsAt: r.startsAt,
      sessionName: r.sessionName,
    }));
    return {
      data: {
        totalLabel: formatEuros(total),
        items: items.map((i) => ({ bookingId: i.bookingId, student: i.studentName, amount: formatEuros(i.amountCents), lesson: `${i.sessionName}, ${fmtDay(i.startsAt, ctx.zone)}` })),
      },
      cards: [{ type: "payments", totalCents: total, items }],
    };
  },
});

async function dueByIds(ctx: Parameters<ReadTool["run"]>[0], ids: string[]) {
  const rows = await ctx.api<DueRow[]>("GET", "/v1/payments/due");
  const picked = rows.filter((r) => ids.includes(r.bookingId));
  if (picked.length === 0) throw new ToolError("Aucun de ces paiements n'est en attente. Relance list_unpaid.");
  return picked;
}

const markPaid = write({
  name: "mark_paid",
  agent: "admin",
  sensitive: false,
  description: "Enregistre des paiements reçus sur place (espèces, carte, virement) pour des réservations en attente (identifiants donnés par list_unpaid).",
  schema: z.object({ bookingIds: z.array(z.string()).min(1).max(50), method: z.enum(["cash", "card_on_site", "transfer"]) }),
  async prepare(ctx, input) {
    const rows = await dueByIds(ctx, input.bookingIds);
    const total = rows.reduce((s, r) => s + r.priceCents, 0);
    const method = { cash: "espèces", card_on_site: "carte sur place", transfer: "virement" }[input.method];
    return {
      summary: `Marquer ${rows.length} paiement(s) comme reçus (${formatEuros(total)}, ${method})`,
      details: rows.map((r) => ({ label: `${r.firstName} ${r.lastName}`.trim(), value: `${formatEuros(r.priceCents)} · ${r.sessionName}, ${fmtDay(r.startsAt, ctx.zone)}` })),
      plan: { bookingIds: rows.map((r) => r.bookingId), method: input.method },
    };
  },
  async execute(ctx, plan) {
    const done: string[] = [];
    for (const id of plan.bookingIds as string[]) {
      await ctx.api("POST", `/v1/bookings/${id}/mark-paid`, { method: plan.method });
      done.push(id);
    }
    return { result: { count: done.length }, undo: { bookingIds: done } };
  },
  async undo(ctx, undo) {
    for (const id of undo.bookingIds as string[]) await ctx.api("POST", `/v1/bookings/${id}/mark-unpaid`);
  },
});

const sendPaymentLinks = write({
  name: "send_payment_links",
  agent: "admin",
  sensitive: true,
  description: "Envoie à chaque élève concerné un email avec le montant dû et un lien pour payer (identifiants de réservation donnés par list_unpaid).",
  schema: z.object({ bookingIds: z.array(z.string()).min(1).max(50) }),
  async prepare(ctx, input) {
    const rows = await dueByIds(ctx, input.bookingIds);
    const total = rows.reduce((s, r) => s + r.priceCents, 0);
    const people = new Set(rows.map((r) => r.studentId)).size;
    return {
      summary: `Envoyer ${rows.length} lien(s) de paiement à ${people} élève(s), ${formatEuros(total)} au total`,
      details: rows.map((r) => ({ label: `${r.firstName} ${r.lastName}`.trim(), value: `${formatEuros(r.priceCents)} · ${r.sessionName}, ${fmtDay(r.startsAt, ctx.zone)}` })),
      plan: { bookingIds: rows.map((r) => r.bookingId) },
    };
  },
  async execute(ctx, plan) {
    let sent = 0;
    const failed: string[] = [];
    for (const id of plan.bookingIds as string[]) {
      try {
        const r = await ctx.api<{ sent: boolean }>("POST", `/v1/bookings/${id}/payment-request`);
        if (r.sent) sent++;
      } catch (err) {
        failed.push(err instanceof Error ? err.message : String(err));
      }
    }
    return { result: { sent, failed }, undo: null };
  },
});

const exportAccounting = read({
  name: "export_accounting",
  agent: "admin",
  description: "Prépare l'export comptable (CSV) des paiements reçus entre deux dates ; le coach le télécharge depuis la carte.",
  schema: z.object({ from: ymd, to: ymd }),
  async run(ctx, input) {
    const r = await ctx.api<{ rows: number; totalCents: number; totalLabel: string }>("GET", `/v1/payments/export?from=${input.from}&to=${input.to}&format=json`);
    return { data: r, cards: [{ type: "export", from: input.from, to: input.to, rows: r.rows, totalCents: r.totalCents }] };
  },
});

export const TOOLS: Tool[] = [
  listLessons,
  listFreeSlots,
  createAvailability,
  moveLesson,
  bookCourt,
  getStudentHistory,
  addLessonNote,
  createTrainingPlan,
  sendTip,
  listUnpaid,
  markPaid,
  sendPaymentLinks,
  exportAccounting,
  ...COMMUNICATION_TOOLS,
  ...AUTOMATION_TOOLS,
];

export const toolByName = (name: string) => TOOLS.find((t) => t.name === name);

/** A move that emails the students, a shared report: these also go out to a student. */
export function isSensitive(tool: WriteTool, plan: Record<string, unknown>): boolean {
  if (tool.sensitive) return true;
  if (tool.name === "move_lesson") return Boolean(plan.notify);
  // A rule that will write to students on its own.
  if (tool.name === "create_automation") return (plan.action as { type: string }).type === "message_student" && !plan.requireApproval;
  if (tool.name === "add_lesson_note") return (plan.note as { visibility: string }).visibility === "shared";
  return false;
}
