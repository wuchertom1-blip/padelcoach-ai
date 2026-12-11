import { Hono } from "hono";
import { type AppEnv, type Deps, userDb } from "../context.js";
import { asSystem } from "../db.js";
import { bookingToken } from "../services/booking.js";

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

  return r;
}
