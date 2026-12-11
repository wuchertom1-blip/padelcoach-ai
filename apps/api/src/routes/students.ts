import { Hono } from "hono";
import { type AppEnv, type Deps, userDb } from "../context.js";

/** Phase 1: list only. The full student file (history, notes, progression) comes in Phase 3. */
export function studentRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  r.get("/students", async (c) =>
    c.json(
      await userDb(deps, c, (tx) => tx`
        select s.id, s.first_name, s.last_name, s.level::float as level,
               count(b.id) filter (where b.status in ('attended', 'booked'))::int as lesson_count,
               max(l.starts_at) filter (where l.starts_at < now() and b.status = 'attended') as last_lesson_at
        from coach_students cs
        join students s on s.id = cs.student_id
        left join bookings b on b.student_id = s.id and b.coach_id = cs.coach_id
        left join lessons l on l.id = b.lesson_id
        where cs.coach_id = ${c.get("coachId")}
        group by s.id order by s.first_name, s.last_name`),
    ),
  );
  return r;
}
