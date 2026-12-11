import {
  type StatBooking,
  categoryProgress,
  goalInputSchema,
  goalPatchSchema,
  lessonNoteInputSchema,
  plannedSessionPatchSchema,
  skillCategoryInputSchema,
  studentInputSchema,
  studentPatchSchema,
  studentStats,
  trainingPlanInputSchema,
} from "@padelcoach/core";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { type AppEnv, type Ctx, type Deps, audit, body, notFound, userDb } from "../context.js";
import { type Tx, asSystem, iso } from "../db.js";
import { bookingToken, loadBooking } from "../services/booking.js";
import { compose, manageUrl, sendEmail } from "../services/notify.js";

const planPatchSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  shared: z.boolean().optional(),
  archived: z.boolean().optional(),
});
const messageSchema = z.object({ text: z.string().trim().min(1).max(2000) });
const newSessionSchema = z.object({ title: z.string().trim().min(1).max(120), categoryIds: z.array(z.string().uuid()).max(12).default([]) });

async function requireStudent(tx: Tx, coachId: string, studentId: string) {
  const [row] = await tx`select student_id from coach_students where coach_id = ${coachId} and student_id = ${studentId}`;
  if (!row) notFound("Élève");
}

async function requireCategories(tx: Tx, coachId: string, ids: readonly string[]) {
  if (ids.length === 0) return;
  const [{ n }] = (await tx`
    select count(*)::int as n from skill_categories where coach_id = ${coachId} and id in ${tx(ids as string[])}`) as unknown as [{ n: number }];
  if (n !== new Set(ids).size) throw new HTTPException(400, { message: "Catégorie inconnue" });
}

const userIdOf = (c: Ctx) => c.get("userId");

/** Student file: profile, history, stats, lesson reports, plans and goals. */
export function studentRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  r.get("/students", async (c) =>
    c.json(
      await userDb(deps, c, (tx) => tx`
        select s.id, s.first_name, s.last_name, s.email, s.phone, cs.level::float as level, cs.archived_at,
               count(b.id) filter (where b.status in ('attended', 'booked') and l.starts_at <= now())::int as lesson_count,
               max(l.starts_at) filter (where l.starts_at <= now() and b.status in ('attended', 'booked')) as last_lesson_at,
               min(l.starts_at) filter (where l.starts_at > now() and b.status in ('booked', 'pending_payment')) as next_lesson_at
        from coach_students cs
        join students s on s.id = cs.student_id
        left join bookings b on b.student_id = s.id and b.coach_id = cs.coach_id
        left join lessons l on l.id = b.lesson_id
        where cs.coach_id = ${c.get("coachId")} and (cs.archived_at is null or ${c.req.query("archived") === "1"})
        group by s.id, cs.level, cs.archived_at order by s.first_name, s.last_name`),
    ),
  );

  /** Coach adds a student by hand (met at the club, phone booking…). */
  r.post("/students", async (c) => {
    const input = await body(c, studentInputSchema);
    // System role: the new student row is not readable under RLS until it is linked to the coach.
    // The coach id comes from the auth middleware, which already checked the user may act for it.
    const row = await asSystem(deps.sql, async (tx) => {
      const coachId = c.get("coachId");
      let studentId: string | null = null;
      if (input.email) {
        // Same email = same person, possibly already followed by another coach. Their identity is not overwritten.
        const [found] = await tx`select id from students where lower(email) = lower(${input.email})`;
        studentId = (found?.id as string | undefined) ?? null;
      }
      if (!studentId) {
        const [s] = await tx`
          insert into students (first_name, last_name, email, phone) values (${input.firstName}, ${input.lastName}, ${input.email}, ${input.phone})
          returning id`;
        studentId = s!.id as string;
      }
      await tx`
        insert into coach_students (coach_id, student_id, level, dominant_hand, side, goals, private_notes)
        values (${coachId}, ${studentId}, ${input.level}, ${input.dominantHand}, ${input.side}, ${input.goals}, ${input.privateNotes})
        on conflict (coach_id, student_id) do update set archived_at = null`;
      await audit(tx, { coachId, userId: userIdOf(c), action: "create", entity: "student", entityId: studentId, after: input });
      return { id: studentId };
    });
    return c.json(row, 201);
  });

  r.patch("/students/:id", async (c) => {
    const input = await body(c, studentPatchSchema);
    const id = c.req.param("id");
    const row = await userDb(deps, c, async (tx) => {
      const coachId = c.get("coachId");
      await requireStudent(tx, coachId, id);
      const [s] = await tx`select profile_id from students where id = ${id}`;
      // Name and contact belong to the student once they have an account.
      const identity: Record<string, unknown> = {};
      if (!s!.profileId) {
        if (input.firstName !== undefined) identity.firstName = input.firstName;
        if (input.lastName !== undefined) identity.lastName = input.lastName;
        if (input.email !== undefined) identity.email = input.email;
        if (input.phone !== undefined) identity.phone = input.phone;
      }
      if (Object.keys(identity).length) await tx`update students set ${tx(identity, ...Object.keys(identity))} where id = ${id}`;
      const link: Record<string, unknown> = {};
      for (const k of ["level", "dominantHand", "side", "goals", "privateNotes"] as const) if (input[k] !== undefined) link[k] = input[k];
      if (input.archived !== undefined) link.archivedAt = input.archived ? new Date().toISOString() : null;
      if (Object.keys(link).length) {
        await tx`update coach_students set ${tx(link, ...Object.keys(link))} where coach_id = ${coachId} and student_id = ${id}`;
      }
      await audit(tx, { coachId, userId: userIdOf(c), action: "update", entity: "student", entityId: id, after: input });
      return { id };
    });
    return c.json(row);
  });

  r.get("/students/:id", async (c) => {
    const id = c.req.param("id");
    const coachId = c.get("coachId");
    const out = await userDb(deps, c, async (tx) => {
      const [student] = await tx`
        select s.id, s.first_name, s.last_name, s.email, s.phone, (s.profile_id is not null) as has_account,
               cs.level::float as level, cs.dominant_hand, cs.side, cs.goals, cs.private_notes, cs.whatsapp_consent_at,
               cs.created_at as since, cs.archived_at, co.timezone
        from coach_students cs join students s on s.id = cs.student_id join coaches co on co.id = cs.coach_id
        where cs.coach_id = ${coachId} and cs.student_id = ${id}`;
      if (!student) return null;
      const history = await tx`
        select b.id as booking_id, b.status, b.payment_status, b.payment_mode, b.price_cents, b.late_cancel, b.cancelled_by,
               l.id as lesson_id, l.starts_at, l.ends_at, l.status as lesson_status, ce.name as center_name, ce.color as center_color,
               st.name as session_name, n.id as note_id, n.visibility as note_visibility
        from bookings b join lessons l on l.id = b.lesson_id join centers ce on ce.id = l.center_id
        join session_types st on st.id = l.session_type_id
        left join lesson_notes n on n.lesson_id = l.id and n.student_id = b.student_id
        where b.coach_id = ${coachId} and b.student_id = ${id}
        order by l.starts_at desc limit 300`;
      const notes = await tx`
        select n.id, n.lesson_id, n.comment, n.visibility, n.tip_url, n.updated_at, l.starts_at, st.name as session_name,
               coalesce(json_agg(json_build_object('categoryId', r.category_id, 'rating', r.rating)) filter (where r.note_id is not null), '[]') as ratings
        from lesson_notes n join lessons l on l.id = n.lesson_id join session_types st on st.id = l.session_type_id
        left join lesson_note_ratings r on r.note_id = n.id
        where n.coach_id = ${coachId} and n.student_id = ${id}
        group by n.id, l.starts_at, st.name order by l.starts_at desc limit 50`;
      const ratings = await tx`
        select r.category_id, r.rating, l.starts_at from lesson_note_ratings r
        join lesson_notes n on n.id = r.note_id join lessons l on l.id = n.lesson_id
        where n.coach_id = ${coachId} and n.student_id = ${id}`;
      const categories = await tx`
        select id, name, position, archived_at from skill_categories where coach_id = ${coachId} order by position, name`;
      const plans = await loadPlans(tx, coachId, id);
      const goals = await tx`
        select id, title, due_date, achieved_at, shared, created_at from student_goals
        where coach_id = ${coachId} and student_id = ${id} order by achieved_at nulls first, due_date nulls last, created_at`;
      return { student, history, notes, ratings, categories, plans, goals };
    });
    if (!out) notFound("Élève");
    const zone = out.student.timezone as string;
    const now = new Date().toISOString();
    const stats = studentStats(
      out.history.map(
        (h): StatBooking => ({
          startsAt: iso(h.startsAt),
          status: h.status as StatBooking["status"],
          paymentStatus: h.paymentStatus as StatBooking["paymentStatus"],
          priceCents: h.priceCents as number,
          cancelledBy: h.cancelledBy as string | null,
          lateCancel: h.lateCancel as boolean,
        }),
      ),
      now,
      zone,
    );
    const progress = categoryProgress(out.ratings.map((x) => ({ categoryId: x.categoryId as string, rating: x.rating as number, at: iso(x.startsAt) })), zone);
    return c.json({ ...out, ratings: undefined, stats, progress });
  });

  // ---- Lesson reports (one per student per lesson)
  r.put("/lessons/:lessonId/notes/:studentId", async (c) => {
    const input = await body(c, lessonNoteInputSchema);
    const { lessonId, studentId } = c.req.param();
    const coachId = c.get("coachId");
    const res = await userDb(deps, c, async (tx) => {
      const [booking] = await tx`
        select b.id from bookings b where b.coach_id = ${coachId} and b.lesson_id = ${lessonId} and b.student_id = ${studentId}`;
      if (!booking) notFound("Élève inscrit à ce cours");
      await requireCategories(tx, coachId, input.ratings.map((x) => x.categoryId));
      const [before] = await tx`select id, visibility from lesson_notes where lesson_id = ${lessonId} and student_id = ${studentId}`;
      const nowShared = input.visibility === "shared";
      const [note] = await tx`
        insert into lesson_notes (coach_id, lesson_id, student_id, comment, visibility, tip_url, shared_at)
        values (${coachId}, ${lessonId}, ${studentId}, ${input.comment}, ${input.visibility}, ${input.tipUrl}, ${nowShared ? new Date().toISOString() : null})
        on conflict (lesson_id, student_id) do update
          set comment = excluded.comment, visibility = excluded.visibility, tip_url = excluded.tip_url, updated_at = now(),
              shared_at = case when excluded.visibility = 'shared' then coalesce(lesson_notes.shared_at, now()) else null end
        returning id, comment, visibility, tip_url, shared_at, updated_at`;
      await tx`delete from lesson_note_ratings where note_id = ${note!.id as string}`;
      for (const x of input.ratings) {
        await tx`insert into lesson_note_ratings (coach_id, note_id, category_id, rating) values (${coachId}, ${note!.id as string}, ${x.categoryId}, ${x.rating})`;
      }
      await audit(tx, { coachId, userId: userIdOf(c), action: before ? "update" : "create", entity: "lesson_note", entityId: note!.id as string, after: { visibility: input.visibility, ratings: input.ratings.length } });
      return { note: { ...note!, ratings: input.ratings }, bookingId: booking!.id as string, newlyShared: nowShared && before?.visibility !== "shared" };
    });
    if (res.newlyShared) {
      const d = await asSystem(deps.sql, (tx) => loadBooking(tx, res.bookingId));
      if (d?.email) {
        const m = compose("note_shared", d, { firstName: d.firstName, manageUrl: manageUrl(deps, bookingToken(deps, d.bookingId)) });
        await sendEmail(deps, { coachId, kind: "note_shared", to: d.email, ...m, dedupeKey: `note_shared:${(res.note as unknown as { id: string }).id}` });
      }
    }
    return c.json(res.note);
  });

  r.delete("/lessons/:lessonId/notes/:studentId", async (c) => {
    const { lessonId, studentId } = c.req.param();
    await userDb(deps, c, async (tx) => {
      const [n] = await tx`
        delete from lesson_notes where coach_id = ${c.get("coachId")} and lesson_id = ${lessonId} and student_id = ${studentId} returning id`;
      if (!n) notFound("Compte rendu");
      await audit(tx, { coachId: c.get("coachId"), userId: userIdOf(c), action: "delete", entity: "lesson_note", entityId: n.id as string });
    });
    return c.body(null, 204);
  });

  // ---- Skill categories
  r.get("/skill-categories", async (c) =>
    c.json(
      await userDb(deps, c, (tx) => tx`
        select id, name, position from skill_categories
        where coach_id = ${c.get("coachId")} and archived_at is null order by position, name`),
    ),
  );

  r.post("/skill-categories", async (c) => {
    const input = await body(c, skillCategoryInputSchema);
    const row = await userDb(deps, c, async (tx) => {
      const [row] = await tx`
        insert into skill_categories (coach_id, name, position)
        values (${c.get("coachId")}, ${input.name},
                (select coalesce(max(position), 0) + 1 from skill_categories where coach_id = ${c.get("coachId")}))
        returning id, name, position`;
      await audit(tx, { coachId: c.get("coachId"), userId: userIdOf(c), action: "create", entity: "skill_category", entityId: row!.id as string, after: row });
      return row;
    });
    return c.json(row, 201);
  });

  r.patch("/skill-categories/:id", async (c) => {
    const input = await body(c, skillCategoryInputSchema);
    const row = await userDb(deps, c, async (tx) => {
      const [row] = await tx`
        update skill_categories set name = ${input.name} where id = ${c.req.param("id")} and coach_id = ${c.get("coachId")} and archived_at is null
        returning id, name, position`;
      if (!row) notFound("Catégorie");
      return row;
    });
    return c.json(row);
  });

  /** Archived, not deleted: past ratings keep their category. */
  r.delete("/skill-categories/:id", async (c) => {
    await userDb(deps, c, async (tx) => {
      const [row] = await tx`
        update skill_categories set archived_at = now() where id = ${c.req.param("id")} and coach_id = ${c.get("coachId")} and archived_at is null
        returning id`;
      if (!row) notFound("Catégorie");
      await audit(tx, { coachId: c.get("coachId"), userId: userIdOf(c), action: "archive", entity: "skill_category", entityId: row.id as string });
    });
    return c.body(null, 204);
  });

  r.put("/skill-categories/order", async (c) => {
    const ids = await body(c, z.array(z.string().uuid()).max(100));
    await userDb(deps, c, async (tx) => {
      for (const [i, id] of ids.entries()) {
        await tx`update skill_categories set position = ${i + 1} where id = ${id} and coach_id = ${c.get("coachId")}`;
      }
    });
    return c.body(null, 204);
  });

  // ---- Progression plans
  r.post("/students/:id/plans", async (c) => {
    const input = await body(c, trainingPlanInputSchema);
    const id = c.req.param("id");
    const coachId = c.get("coachId");
    const plan = await userDb(deps, c, async (tx) => {
      await requireStudent(tx, coachId, id);
      await requireCategories(tx, coachId, input.sessions.flatMap((s) => s.categoryIds));
      const [p] = await tx`
        insert into training_plans (coach_id, student_id, title, shared) values (${coachId}, ${id}, ${input.title}, ${input.shared}) returning id`;
      for (const [i, s] of input.sessions.entries()) {
        await tx`
          insert into planned_sessions (coach_id, plan_id, position, title, category_ids)
          values (${coachId}, ${p!.id as string}, ${i + 1}, ${s.title}, ${s.categoryIds})`;
      }
      await audit(tx, { coachId, userId: userIdOf(c), action: "create", entity: "training_plan", entityId: p!.id as string, after: input });
      return (await loadPlans(tx, coachId, id)).find((x) => x.id === p!.id);
    });
    return c.json(plan, 201);
  });

  r.patch("/plans/:id", async (c) => {
    const input = await body(c, planPatchSchema);
    await userDb(deps, c, async (tx) => {
      const [p] = await tx`
        update training_plans set
          title = coalesce(${input.title ?? null}, title),
          shared = coalesce(${input.shared ?? null}, shared),
          archived_at = case when ${input.archived ?? null}::boolean is null then archived_at
                             when ${input.archived ?? null}::boolean then now() else null end
        where id = ${c.req.param("id")} and coach_id = ${c.get("coachId")} returning id`;
      if (!p) notFound("Plan");
    });
    return c.json({ ok: true });
  });

  r.post("/plans/:id/sessions", async (c) => {
    const input = await body(c, newSessionSchema);
    const row = await userDb(deps, c, async (tx) => {
      const [p] = await tx`select id from training_plans where id = ${c.req.param("id")} and coach_id = ${c.get("coachId")}`;
      if (!p) notFound("Plan");
      await requireCategories(tx, c.get("coachId"), input.categoryIds);
      const [s] = await tx`
        insert into planned_sessions (coach_id, plan_id, position, title, category_ids)
        values (${c.get("coachId")}, ${p.id as string},
                (select coalesce(max(position), 0) + 1 from planned_sessions where plan_id = ${p.id as string}), ${input.title}, ${input.categoryIds})
        returning id, position, title, category_ids, lesson_id, done_at`;
      return s;
    });
    return c.json(row, 201);
  });

  r.patch("/planned-sessions/:id", async (c) => {
    const input = await body(c, plannedSessionPatchSchema);
    const row = await userDb(deps, c, async (tx) => {
      const coachId = c.get("coachId");
      if (input.categoryIds) await requireCategories(tx, coachId, input.categoryIds);
      if (input.lessonId) {
        const [l] = await tx`select id from lessons where id = ${input.lessonId} and coach_id = ${coachId}`;
        if (!l) notFound("Cours");
      }
      const patch: Record<string, unknown> = {};
      if (input.title !== undefined) patch.title = input.title;
      if (input.categoryIds !== undefined) patch.categoryIds = input.categoryIds;
      if (input.position !== undefined) patch.position = input.position;
      if (input.lessonId !== undefined) patch.lessonId = input.lessonId;
      if (input.done !== undefined) patch.doneAt = input.done ? new Date().toISOString() : null;
      if (Object.keys(patch).length === 0) throw new HTTPException(400, { message: "Rien à modifier" });
      const [s] = await tx`
        update planned_sessions set ${tx(patch, ...Object.keys(patch))} where id = ${c.req.param("id")} and coach_id = ${coachId}
        returning id, position, title, category_ids, lesson_id, done_at`;
      if (!s) notFound("Séance prévue");
      return s;
    });
    return c.json(row);
  });

  r.delete("/planned-sessions/:id", async (c) => {
    await userDb(deps, c, async (tx) => {
      const [s] = await tx`delete from planned_sessions where id = ${c.req.param("id")} and coach_id = ${c.get("coachId")} returning id`;
      if (!s) notFound("Séance prévue");
    });
    return c.body(null, 204);
  });

  // ---- Goals
  r.post("/students/:id/goals", async (c) => {
    const input = await body(c, goalInputSchema);
    const row = await userDb(deps, c, async (tx) => {
      await requireStudent(tx, c.get("coachId"), c.req.param("id"));
      const [g] = await tx`
        insert into student_goals (coach_id, student_id, title, due_date, shared)
        values (${c.get("coachId")}, ${c.req.param("id")}, ${input.title}, ${input.dueDate}, ${input.shared})
        returning id, title, due_date, achieved_at, shared, created_at`;
      return g;
    });
    return c.json(row, 201);
  });

  r.patch("/goals/:id", async (c) => {
    const input = await body(c, goalPatchSchema);
    const row = await userDb(deps, c, async (tx) => {
      const patch: Record<string, unknown> = {};
      if (input.title !== undefined) patch.title = input.title;
      if (input.dueDate !== undefined) patch.dueDate = input.dueDate;
      if (input.shared !== undefined) patch.shared = input.shared;
      if (input.achieved !== undefined) patch.achievedAt = input.achieved ? new Date().toISOString() : null;
      if (Object.keys(patch).length === 0) throw new HTTPException(400, { message: "Rien à modifier" });
      const [g] = await tx`
        update student_goals set ${tx(patch, ...Object.keys(patch))} where id = ${c.req.param("id")} and coach_id = ${c.get("coachId")}
        returning id, title, due_date, achieved_at, shared, created_at`;
      if (!g) notFound("Objectif");
      return g;
    });
    return c.json(row);
  });

  r.delete("/goals/:id", async (c) => {
    await userDb(deps, c, async (tx) => {
      const [g] = await tx`delete from student_goals where id = ${c.req.param("id")} and coach_id = ${c.get("coachId")} returning id`;
      if (!g) notFound("Objectif");
    });
    return c.body(null, 204);
  });

  /** A short message from the coach (tip, exercise), by email. */
  r.post("/students/:id/messages", async (c) => {
    const input = await body(c, messageSchema);
    const id = c.req.param("id");
    const coachId = c.get("coachId");
    const to = await userDb(deps, c, async (tx) => {
      const [row] = await tx`
        select s.email, s.first_name, co.display_name from coach_students cs join students s on s.id = cs.student_id
        join coaches co on co.id = cs.coach_id where cs.coach_id = ${coachId} and cs.student_id = ${id}`;
      if (!row) notFound("Élève");
      await audit(tx, { coachId, userId: userIdOf(c), action: "message", entity: "student", entityId: id, after: { length: input.text.length } });
      return row!;
    });
    if (!to.email) throw new HTTPException(409, { message: `Pas d'email pour ${to.firstName as string}` });
    const sent = await sendEmail(deps, {
      coachId,
      kind: "coach_tip",
      to: to.email as string,
      subject: `Un conseil de ${to.displayName as string}`,
      text: `Bonjour ${to.firstName as string},\n\n${input.text}\n\n${to.displayName as string} · via PadelCoach AI`,
    });
    return c.json({ sent, to: to.email });
  });

  return r;
}

export async function loadPlans(tx: Tx, coachId: string, studentId: string, sharedOnly = false) {
  const plans = await tx`
    select p.id, p.title, p.shared, p.archived_at, p.created_at,
           coalesce(json_agg(json_build_object('id', s.id, 'position', s.position, 'title', s.title, 'categoryIds', s.category_ids,
                                               'lessonId', s.lesson_id, 'doneAt', s.done_at) order by s.position, s.created_at)
                    filter (where s.id is not null), '[]') as sessions
    from training_plans p left join planned_sessions s on s.plan_id = p.id
    where p.coach_id = ${coachId} and p.student_id = ${studentId} and p.archived_at is null and (p.shared or ${!sharedOnly})
    group by p.id order by p.created_at desc`;
  return plans.map((p) => ({ ...p, id: p.id as string }));
}
