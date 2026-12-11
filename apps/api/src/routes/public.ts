import { cancellationTerms, computeFreeSlots, joinableLessons, publicBookingSchema, waitlistInputSchema } from "@padelcoach/core";
import { type Context, Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { type Deps, parse } from "../context.js";
import { asSystem } from "../db.js";
import { loadScheduling } from "../scheduling.js";
import {
  cancelBooking,
  createPublicBooking,
  isPayableDebt,
  loadBooking,
  readBookingToken,
  retryCheckout,
} from "../services/booking.js";
import { lessonIcs } from "../services/notify.js";

const publicSlotsSchema = z.object({
  sessionTypeId: z.string().uuid(),
  centerId: z.string().uuid().optional(),
  from: z.string().datetime({ offset: true }),
  to: z.string().datetime({ offset: true }),
});

async function json(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new HTTPException(400, { message: "JSON invalide" });
  }
}

/** No account needed: what a student sees through the coach's public link. Only public fields leave here. */
export function publicRoutes(deps: Deps) {
  const r = new Hono();

  r.get("/public/coaches/:slug", async (c) => {
    const out = await asSystem(deps.sql, async (tx) => {
      const [coach] = await tx`
        select id, display_name, slug, timezone, cancel_free_hours, booking_horizon_days, min_notice_minutes,
               (stripe_account_id is not null and stripe_charges_enabled) as online_payment
        from coaches where slug = ${c.req.param("slug")}`;
      if (!coach) return null;
      const centers = await tx`
        select id, name, address, color, payment_rule from centers
        where coach_id = ${coach.id as string} and archived_at is null order by name`;
      const types = await tx`
        select st.id, st.name, st.description, st.level, st.duration_minutes, st.min_students, st.max_students, st.color,
               json_agg(json_build_object('centerId', sp.center_id, 'priceCents', sp.price_cents) order by sp.price_cents) as prices
        from session_types st
        join session_prices sp on sp.session_type_id = st.id
        join centers ce on ce.id = sp.center_id and ce.archived_at is null
        where st.coach_id = ${coach.id as string} and st.archived_at is null
        group by st.id order by st.max_students, st.name`;
      const { id: _id, ...publicCoach } = coach;
      return { coach: publicCoach, centers, sessionTypes: types };
    });
    if (!out) throw new HTTPException(404, { message: "Coach introuvable" });
    return c.json(out);
  });

  /** Free start times for a new lesson + existing group lessons with seats left. */
  r.get("/public/coaches/:slug/slots", async (c) => {
    const q = parse(publicSlotsSchema, c.req.query());
    const now = new Date();
    const out = await asSystem(deps.sql, async (tx) => {
      const [coach] = await tx`select id, booking_horizon_days from coaches where slug = ${c.req.param("slug")}`;
      if (!coach) throw new HTTPException(404, { message: "Coach introuvable" });
      const horizon = new Date(now.getTime() + (coach.bookingHorizonDays as number) * 86_400_000).toISOString();
      const qFrom = new Date(q.from).toISOString();
      const qTo = new Date(q.to).toISOString();
      const from = qFrom > now.toISOString() ? qFrom : now.toISOString();
      const to = qTo < horizon ? qTo : horizon;
      if (to <= from) return { slots: [], lessons: [] };
      if (Date.parse(to) - Date.parse(from) > 32 * 86_400_000) throw new HTTPException(400, { message: "Plage max 31 jours" });
      const data = await loadScheduling(tx, coach.id as string, from, to);
      const st = data.sessionTypes.find((s) => s.id === q.sessionTypeId);
      if (!st || st.centerIds.length === 0) throw new HTTPException(404, { message: "Type de séance introuvable" });
      const slots = computeFreeSlots({
        from,
        to,
        centers: data.centers,
        rules: data.rules,
        exceptions: data.exceptions,
        sessionType: st,
        lessons: data.lessons,
        externalEvents: data.externalEvents,
        travelTimes: data.travelTimes,
        defaultTravelMinutes: data.coach.defaultTravelMinutes,
        centerId: q.centerId,
        now: now.toISOString(),
        minNoticeMinutes: data.coach.minNoticeMinutes,
      });
      const lessons = joinableLessons(data.lessons, st, {
        from,
        to,
        now: now.toISOString(),
        minNoticeMinutes: data.coach.minNoticeMinutes,
        centerId: q.centerId,
      });
      return {
        slots: slots.map((s) => ({ centerId: s.centerId, startsAt: s.startsAt, endsAt: s.endsAt })),
        lessons,
      };
    });
    return c.json(out);
  });

  r.post("/public/coaches/:slug/bookings", async (c) => {
    const input = parse(publicBookingSchema, await json(c));
    const key = c.req.header("idempotency-key") ?? null;
    if (key && !/^[A-Za-z0-9_-]{8,80}$/.test(key)) throw new HTTPException(400, { message: "Idempotency-Key invalide" });
    const res = await createPublicBooking(deps, c.req.param("slug"), input, key);
    return c.json(res, 201);
  });

  r.post("/public/coaches/:slug/waitlist", async (c) => {
    const input = parse(waitlistInputSchema, await json(c));
    const id = await asSystem(deps.sql, async (tx) => {
      const [coach] = await tx`select id from coaches where slug = ${c.req.param("slug")}`;
      if (!coach) throw new HTTPException(404, { message: "Coach introuvable" });
      const coachId = coach.id as string;
      const [st] = await tx`select id from session_types where id = ${input.sessionTypeId} and coach_id = ${coachId} and archived_at is null`;
      if (!st) throw new HTTPException(404, { message: "Type de séance introuvable" });
      const s = input.student;
      const [student] = await tx`
        insert into students (first_name, last_name, email, phone) values (${s.firstName}, ${s.lastName}, ${s.email}, ${s.phone})
        on conflict ((lower(email))) where email is not null do update set phone = coalesce(students.phone, excluded.phone)
        returning id`;
      await tx`insert into coach_students (coach_id, student_id) values (${coachId}, ${student!.id as string}) on conflict do nothing`;
      const [row] = await tx`
        insert into waitlist_entries (coach_id, student_id, session_type_id, center_id, day)
        values (${coachId}, ${student!.id as string}, ${input.sessionTypeId}, ${input.centerId}, ${input.day})
        on conflict (student_id, session_type_id, coalesce(center_id, '00000000-0000-0000-0000-000000000000'::uuid), day)
          do update set status = 'waiting', notified_at = null
        returning id`;
      return row!.id as string;
    });
    return c.json({ id }, 201);
  });

  // --- Manage a booking with the signed link from the confirmation email ---
  const byToken = async (token: string) => {
    const id = readBookingToken(deps, token);
    if (!id) throw new HTTPException(404, { message: "Lien invalide" });
    const d = await asSystem(deps.sql, (tx) => loadBooking(tx, id));
    if (!d) throw new HTTPException(404, { message: "Réservation introuvable" });
    return d;
  };

  r.get("/public/bookings/:token", async (c) => {
    const d = await byToken(c.req.param("token"));
    const now = new Date().toISOString();
    const terms = cancellationTerms(d.startsAt, now, d.cancelFreeHours);
    const note = await asSystem(deps.sql, async (tx) => {
      const [n] = await tx`
        select n.comment, n.tip_url, n.shared_at,
               coalesce(json_agg(json_build_object('category', sc.name, 'rating', r.rating) order by sc.position)
                        filter (where r.note_id is not null), '[]') as ratings
        from lesson_notes n left join lesson_note_ratings r on r.note_id = n.id
        left join skill_categories sc on sc.id = r.category_id
        where n.lesson_id = ${d.lessonId} and n.student_id = ${d.studentId} and n.visibility = 'shared'
        group by n.id`;
      return n ?? null;
    });
    const [coachPay] = await deps.sql`select stripe_charges_enabled from coaches where id = ${d.coachId}`;
    return c.json({
      id: d.bookingId,
      coach: { name: d.coachName, slug: d.coachSlug, timezone: d.timezone },
      lesson: { sessionName: d.sessionName, centerName: d.centerName, centerAddress: d.centerAddress, startsAt: d.startsAt, endsAt: d.endsAt, status: d.lessonStatus },
      student: { firstName: d.firstName },
      status: d.status,
      paymentMode: d.paymentMode,
      paymentStatus: d.paymentStatus,
      priceCents: d.priceCents,
      holdExpiresAt: d.holdExpiresAt,
      lateCancel: d.lateCancel,
      /** Money still owed after the lesson, payable online when the coach accepts online payments. */
      debtPayableOnline: isPayableDebt(d) && d.status !== "booked" && Boolean(coachPay?.stripeChargesEnabled),
      coachNote: note,
      cancellation: {
        possible: (d.status === "booked" || d.status === "pending_payment") && d.startsAt > now,
        free: terms.free || d.status === "pending_payment",
        deadline: terms.deadline,
        freeHours: d.cancelFreeHours,
      },
    });
  });

  r.post("/public/bookings/:token/cancel", async (c) => {
    const d = await byToken(c.req.param("token"));
    const res = await cancelBooking(deps, d.bookingId, "student");
    return c.json(res);
  });

  r.post("/public/bookings/:token/pay", async (c) => {
    const d = await byToken(c.req.param("token"));
    return c.json({ checkoutUrl: await retryCheckout(deps, d.bookingId) });
  });

  r.get("/public/bookings/:token/ics", async (c) => {
    const d = await byToken(c.req.param("token"));
    c.header("content-type", "text/calendar; charset=utf-8");
    c.header("content-disposition", 'attachment; filename="cours-padel.ics"');
    return c.body(lessonIcs(d.lessonId, d, d.status === "cancelled" || d.lessonStatus === "cancelled"));
  });

  return r;
}
