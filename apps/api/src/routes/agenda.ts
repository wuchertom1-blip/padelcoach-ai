import {
  computeFreeSlots,
  expandAvailability,
  findLessonConflicts,
  lessonInputSchema,
  rangeQuerySchema,
  slotsQuerySchema,
  toWindows,
} from "@padelcoach/core";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { type AppEnv, type Deps, audit, body, notFound, parse, userDb } from "../context.js";
import { loadScheduling } from "../scheduling.js";
import { asSystem } from "../db.js";
import { bookingToken, cancelLesson, loadBooking } from "../services/booking.js";
import { compose, manageUrl, sendEmail } from "../services/notify.js";
import { syncLessonToCalendar } from "../services/calendar-sync.js";

const lessonPatchSchema = z.object({
  startsAt: z.string().datetime({ offset: true }).optional(),
  endsAt: z.string().datetime({ offset: true }).optional(),
  centerId: z.string().uuid().optional(),
  status: z.enum(["scheduled", "confirmed", "completed", "cancelled"]).optional(),
  courtStatus: z.enum(["not_needed", "to_book", "requested", "booked"]).optional(),
  notes: z.string().max(2000).optional(),
  /** Email the booked students when the lesson moves. */
  notifyStudents: z.boolean().optional(),
});

export function agendaRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  /** Everything the agenda screen draws: availability windows, lessons, personal events. */
  r.get("/agenda", async (c) => {
    const q = parse(rangeQuerySchema, c.req.query());
    const data = await userDb(deps, c, (tx) => loadScheduling(tx, c.get("coachId"), q.from, q.to));
    const windows = toWindows(
      expandAvailability({ rules: data.rules, exceptions: data.exceptions, centers: data.centers, from: q.from, to: q.to }),
    );
    return c.json({
      centers: data.centers,
      sessionTypes: data.sessionTypes,
      windows,
      lessons: data.lessons.filter((l) => l.endsAt > q.from && l.startsAt < q.to),
      externalEvents: data.externalEvents,
    });
  });

  /** Bookable start times for one session type. */
  r.get("/slots", async (c) => {
    const q = parse(slotsQuerySchema, c.req.query());
    const data = await userDb(deps, c, (tx) => loadScheduling(tx, c.get("coachId"), q.from, q.to));
    const sessionType = data.sessionTypes.find((s) => s.id === q.sessionTypeId);
    if (!sessionType) notFound("Type de séance");
    const slots = computeFreeSlots({
      from: q.from,
      to: q.to,
      centers: data.centers,
      rules: data.rules,
      exceptions: data.exceptions,
      sessionType,
      lessons: data.lessons,
      externalEvents: data.externalEvents,
      travelTimes: data.travelTimes,
      defaultTravelMinutes: data.coach.defaultTravelMinutes,
      centerId: q.centerId,
      now: new Date().toISOString(),
      minNoticeMinutes: data.coach.minNoticeMinutes,
    });
    return c.json(slots);
  });

  r.get("/lessons", async (c) => {
    const q = parse(rangeQuerySchema, c.req.query());
    return c.json(
      await userDb(deps, c, (tx) => tx`
        select l.id, l.center_id, l.session_type_id, l.court_id, l.starts_at, l.ends_at, l.status, l.court_status, l.notes,
               coalesce(json_agg(json_build_object('studentId', s.id, 'firstName', s.first_name, 'lastName', s.last_name,
                                                   'status', b.status, 'paymentStatus', b.payment_status))
                        filter (where b.id is not null), '[]') as bookings
        from lessons l
        left join bookings b on b.lesson_id = l.id
        left join students s on s.id = b.student_id
        where l.coach_id = ${c.get("coachId")} and l.ends_at > ${q.from} and l.starts_at < ${q.to}
        group by l.id order by l.starts_at`),
    );
  });

  /** Coach creates a lesson directly (students book from Phase 2). */
  r.post("/lessons", async (c) => {
    const input = await body(c, lessonInputSchema);
    const lesson = await userDb(deps, c, async (tx) => {
      const [st] = await tx`
        select duration_minutes from session_types where id = ${input.sessionTypeId} and coach_id = ${c.get("coachId")} and archived_at is null`;
      if (!st) notFound("Type de séance");
      const endsAt = input.endsAt ?? new Date(Date.parse(input.startsAt) + (st.durationMinutes as number) * 60_000).toISOString();
      const data = await loadScheduling(tx, c.get("coachId"), input.startsAt, endsAt);
      if (!data.centers.some((x) => x.id === input.centerId)) notFound("Centre");
      const conflicts = findLessonConflicts(
        { centerId: input.centerId, startsAt: input.startsAt, endsAt },
        data.lessons,
        data.travelTimes,
        data.coach.defaultTravelMinutes,
      );
      if (conflicts.length > 0) {
        throw new HTTPException(409, {
          message: conflicts.some((x) => x.reason === "overlap") ? "Ce créneau chevauche un autre cours" : "Pas assez de temps de trajet avec un autre cours",
          cause: conflicts,
        });
      }
      const [row] = await tx`
        insert into lessons (coach_id, center_id, session_type_id, court_id, starts_at, ends_at, notes)
        values (${c.get("coachId")}, ${input.centerId}, ${input.sessionTypeId}, ${input.courtId}, ${input.startsAt}, ${endsAt}, ${input.notes})
        returning id, center_id, session_type_id, court_id, starts_at, ends_at, status, court_status, notes`;
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "create", entity: "lesson", entityId: row!.id as string, after: row });
      return row!;
    });
    await syncLessonToCalendar(deps, c.get("coachId"), lesson.id as string);
    return c.json(lesson, 201);
  });

  /** Would moving this lesson clash with another one (overlap or travel time)? Nothing is changed. */
  r.post("/lessons/:id/check-move", async (c) => {
    const input = await body(c, z.object({ startsAt: z.iso.datetime({ offset: true }) }));
    const id = c.req.param("id");
    return c.json(
      await userDb(deps, c, async (tx) => {
        const [before] = await tx`select * from lessons where id = ${id} and coach_id = ${c.get("coachId")}`;
        if (!before) notFound("Cours");
        const duration = (before.endsAt as Date).getTime() - (before.startsAt as Date).getTime();
        const endsAt = new Date(Date.parse(input.startsAt) + duration).toISOString();
        const data = await loadScheduling(tx, c.get("coachId"), input.startsAt, endsAt);
        const conflicts = findLessonConflicts({ id, centerId: before.centerId as string, startsAt: input.startsAt, endsAt }, data.lessons, data.travelTimes, data.coach.defaultTravelMinutes);
        if (conflicts.length === 0) return { conflicts: [] };
        const rows = await tx`
          select l.id, l.starts_at, l.ends_at, st.name as session_name, ce.name as center_name
          from lessons l join session_types st on st.id = l.session_type_id join centers ce on ce.id = l.center_id
          where l.id in ${tx(conflicts.map((x) => x.lessonId))}`;
        return {
          conflicts: conflicts.map((x) => {
            const r = rows.find((row) => row.id === x.lessonId)!;
            return { lessonId: x.lessonId, reason: x.reason, startsAt: r.startsAt, endsAt: r.endsAt, sessionName: r.sessionName, centerName: r.centerName };
          }),
        };
      }),
    );
  });

  r.patch("/lessons/:id", async (c) => {
    const input = await body(c, lessonPatchSchema);
    const id = c.req.param("id");
    if (input.status === "cancelled") {
      // Same path as the cancel button: students are told and refunded.
      await userDb(deps, c, async (tx) => {
        const [l] = await tx`select id from lessons where id = ${id} and coach_id = ${c.get("coachId")}`;
        if (!l) notFound("Cours");
      });
      await cancelLesson(deps, c.get("coachId"), id, "coach", null, c.get("userId"));
      const [row] = await deps.sql`
        select id, center_id, session_type_id, court_id, starts_at, ends_at, status, court_status, notes from lessons where id = ${id}`;
      return c.json(row);
    }
    const lesson = await userDb(deps, c, async (tx) => {
      const [before] = await tx`select * from lessons where id = ${id} and coach_id = ${c.get("coachId")}`;
      if (!before) notFound("Cours");
      const moving = input.startsAt || input.endsAt || input.centerId;
      const startsAt = input.startsAt ?? (before.startsAt as Date).toISOString();
      const duration = (before.endsAt as Date).getTime() - (before.startsAt as Date).getTime();
      const endsAt = input.endsAt ?? (input.startsAt ? new Date(Date.parse(startsAt) + duration).toISOString() : (before.endsAt as Date).toISOString());
      const centerId = input.centerId ?? (before.centerId as string);
      if (moving && input.status !== "cancelled") {
        const data = await loadScheduling(tx, c.get("coachId"), startsAt, endsAt);
        const conflicts = findLessonConflicts({ id, centerId, startsAt, endsAt }, data.lessons, data.travelTimes, data.coach.defaultTravelMinutes);
        if (conflicts.length > 0) throw new HTTPException(409, { message: "Conflit avec un autre cours", cause: conflicts });
      }
      const [after] = await tx`
        update lessons set starts_at = ${startsAt}, ends_at = ${endsAt}, center_id = ${centerId},
          status = ${input.status ?? (before.status as string)}, court_status = ${input.courtStatus ?? (before.courtStatus as string)},
          notes = ${input.notes ?? (before.notes as string)}
        where id = ${id}
        returning id, center_id, session_type_id, court_id, starts_at, ends_at, status, court_status, notes`;
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: input.status === "cancelled" ? "cancel" : "update", entity: "lesson", entityId: id, before, after });
      const moved = (before.startsAt as Date).getTime() !== (after!.startsAt as Date).getTime() || before.centerId !== after!.centerId;
      return { after: after!, moved, previousStartsAt: (before.startsAt as Date).toISOString() };
    });
    await syncLessonToCalendar(deps, c.get("coachId"), id);
    if (input.notifyStudents && lesson.moved) {
      const notified = await notifyLessonMoved(deps, c.get("coachId"), id, lesson.previousStartsAt);
      return c.json({ ...lesson.after, notified });
    }
    return c.json(lesson.after);
  });

  return r;
}

/** Tells every booked student that the lesson moved. Returns how many were emailed. */
async function notifyLessonMoved(deps: Deps, coachId: string, lessonId: string, previousStartsAt: string): Promise<number> {
  const bookings = await deps.sql`
    select id from bookings where lesson_id = ${lessonId} and status in ('booked', 'pending_payment')`;
  let sent = 0;
  for (const b of bookings) {
    const d = await asSystem(deps.sql, (tx) => loadBooking(tx, b.id as string));
    if (!d?.email) continue;
    const m = compose("lesson_moved", d, { firstName: d.firstName, previousStartsAt, manageUrl: manageUrl(deps, bookingToken(deps, d.bookingId)) });
    if (await sendEmail(deps, { coachId, kind: "lesson_moved", to: d.email, ...m, dedupeKey: `lesson_moved:${d.bookingId}:${d.startsAt}` })) sent++;
  }
  return sent;
}
