import { categoryProgress } from "@padelcoach/core";
import { Hono } from "hono";
import { type AppEnv, type Deps, userDb } from "../context.js";
import { asSystem, iso } from "../db.js";
import { bookingToken } from "../services/booking.js";
import { loadPlans } from "./students.js";

/**
 * Student space (signed-in student or parent). Works without a coach space.
 * Bookings made through public links are attached to the account by its confirmed email.
 */
export function studentRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  r.get("/student/bookings", async (c) => {
    const userId = c.get("userId");
    await asSystem(deps.sql, (tx) => tx`
      update students s set profile_id = ${userId}
      from auth.users u
      where u.id = ${userId} and s.profile_id is null and s.email is not null and lower(s.email) = lower(u.email)
        and (u.email_confirmed_at is not null or ${deps.env.AUTH_MODE === "dev"})`);
    // RLS (bookings_student_read) decides which bookings are visible; names of other students never leave.
    const rows = await userDb(deps, c, (tx) => tx`
      select b.id, b.status, b.payment_mode, b.payment_status, b.price_cents, b.lesson_id, b.coach_id, b.student_id
      from bookings b where b.student_id in (select public.my_student_ids())
      order by b.created_at desc limit 200`);
    if (rows.length === 0) return c.json([]);
    const ids = rows.map((r) => r.lessonId as string);
    const lessons = await asSystem(deps.sql, (tx) => tx`
      select l.id, l.starts_at, l.ends_at, l.status, ce.name as center_name, ce.address as center_address,
             st.name as session_name, co.display_name as coach_name, co.slug as coach_slug
      from lessons l join centers ce on ce.id = l.center_id join session_types st on st.id = l.session_type_id
      join coaches co on co.id = l.coach_id
      where l.id in ${deps.sql(ids)}`);
    const byId = new Map(lessons.map((l) => [l.id as string, l]));
    return c.json(
      rows
        .map((b) => ({ ...b, lesson: byId.get(b.lessonId as string), manageToken: bookingToken(deps, b.id as string) }))
        .sort((a, b) => String(a.lesson?.startsAt).localeCompare(String(b.lesson?.startsAt))),
    );
  });

  /** What coaches shared: lesson reports, progression by category (radar), plans and goals. Never private notes. */
  r.get("/student/progress", async (c) => {
    const ids = (await userDb(deps, c, (tx) => tx`select s as id from public.my_student_ids() s`)).map((x) => x.id as string);
    if (ids.length === 0) return c.json([]);
    const out = await asSystem(deps.sql, async (tx) => {
      const coaches = await tx`
        select distinct co.id, co.display_name, co.slug, co.timezone, cs.student_id
        from coach_students cs join coaches co on co.id = cs.coach_id where cs.student_id in ${tx(ids)}`;
      const result = [];
      for (const co of coaches) {
        const coachId = co.id as string;
        const studentId = co.studentId as string;
        const categories = await tx`
          select id, name from skill_categories where coach_id = ${coachId} order by position, name`;
        const notes = await tx`
          select n.id, n.comment, n.tip_url, n.shared_at, l.starts_at, st.name as session_name,
                 coalesce(json_agg(json_build_object('categoryId', r.category_id, 'rating', r.rating)) filter (where r.note_id is not null), '[]') as ratings
          from lesson_notes n join lessons l on l.id = n.lesson_id join session_types st on st.id = l.session_type_id
          left join lesson_note_ratings r on r.note_id = n.id
          where n.coach_id = ${coachId} and n.student_id = ${studentId} and n.visibility = 'shared'
          group by n.id, l.starts_at, st.name order by l.starts_at desc limit 50`;
        const ratings = notes.flatMap((n) =>
          (n.ratings as { categoryId: string; rating: number }[]).map((x) => ({ ...x, at: iso(n.startsAt) })),
        );
        const plans = await loadPlans(tx, coachId, studentId, true);
        const goals = await tx`
          select id, title, due_date, achieved_at from student_goals
          where coach_id = ${coachId} and student_id = ${studentId} and shared order by achieved_at nulls first, due_date nulls last`;
        result.push({
          coach: { displayName: co.displayName, slug: co.slug },
          categories,
          notes,
          progress: categoryProgress(ratings, co.timezone as string),
          plans,
          goals,
        });
      }
      return result;
    });
    return c.json(out);
  });

  return r;
}
