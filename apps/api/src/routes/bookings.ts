import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { type AppEnv, type Deps, audit, body, notFound, userDb } from "../context.js";
import { asSystem } from "../db.js";
import { formatEuros } from "@padelcoach/core";
import { DateTime } from "luxon";
import { bookingToken, cancelBooking, cancelLesson, isPayableDebt, loadBooking } from "../services/booking.js";
import { compose, manageUrl, sendEmail } from "../services/notify.js";

const markPaidSchema = z.object({ method: z.enum(["cash", "card_on_site", "transfer"]) });
const attendanceSchema = z.object({ status: z.enum(["booked", "attended", "no_show"]) });
const cancelLessonSchema = z.object({ reason: z.string().trim().max(200).optional() });
const exportQuerySchema = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
const addStudentSchema = z.object({ studentId: z.string().uuid() });

/** Coach side of bookings and payments (RLS: only the coach's own rows). */
export function bookingRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  r.get("/lessons/:id", async (c) => {
    const row = await userDb(deps, c, async (tx) => {
      const [l] = await tx`
        select l.id, l.center_id, l.session_type_id, l.court_id, l.starts_at, l.ends_at, l.status, l.court_status, l.notes,
               l.created_by, l.cancel_reason, ce.name as center_name, st.name as session_name, st.min_students, st.max_students
        from lessons l join centers ce on ce.id = l.center_id join session_types st on st.id = l.session_type_id
        where l.id = ${c.req.param("id")} and l.coach_id = ${c.get("coachId")}`;
      if (!l) return null;
      const bookings = await tx`
        select b.id, b.student_id, s.first_name, s.last_name, s.email, s.phone, b.status, b.payment_mode, b.payment_status,
               b.price_cents, b.late_cancel, b.cancelled_by, b.source, b.created_at,
               (select p.provider from payments p where p.booking_id = b.id and p.status in ('succeeded', 'refunded')
                 order by p.created_at desc limit 1) as paid_with
        from bookings b join students s on s.id = b.student_id
        where b.lesson_id = ${l.id as string} order by b.status = 'cancelled', b.created_at`;
      const notes = await tx`
        select n.id, n.student_id, n.comment, n.visibility, n.tip_url, n.updated_at,
               coalesce(json_agg(json_build_object('categoryId', r.category_id, 'rating', r.rating)) filter (where r.note_id is not null), '[]') as ratings
        from lesson_notes n left join lesson_note_ratings r on r.note_id = n.id
        where n.lesson_id = ${l.id as string} group by n.id`;
      return { ...l, bookings, reports: notes };
    });
    if (!row) notFound("Cours");
    return c.json(row);
  });

  r.post("/lessons/:id/cancel", async (c) => {
    const input = await body(c, cancelLessonSchema);
    const id = c.req.param("id");
    // Ownership check under RLS before the system-level cancellation.
    await userDb(deps, c, async (tx) => {
      const [l] = await tx`select id from lessons where id = ${id} and coach_id = ${c.get("coachId")}`;
      if (!l) notFound("Cours");
    });
    return c.json(await cancelLesson(deps, c.get("coachId"), id, "coach", input.reason ?? null, c.get("userId")));
  });

  /** Coach adds one of their students to a lesson (paid on site by default). */
  r.post("/lessons/:id/bookings", async (c) => {
    const input = await body(c, addStudentSchema);
    const row = await userDb(deps, c, async (tx) => {
      const [l] = await tx`
        select l.id, l.center_id, l.session_type_id, st.max_students,
               (select count(*)::int from bookings b where b.lesson_id = l.id and b.status <> 'cancelled') as booked
        from lessons l join session_types st on st.id = l.session_type_id
        where l.id = ${c.req.param("id")} and l.coach_id = ${c.get("coachId")} and l.status in ('scheduled', 'confirmed')
        for update of l`;
      if (!l) notFound("Cours");
      if ((l.booked as number) >= (l.maxStudents as number)) throw new HTTPException(409, { message: "Ce cours est complet" });
      const [cs] = await tx`select student_id from coach_students where coach_id = ${c.get("coachId")} and student_id = ${input.studentId}`;
      if (!cs) notFound("Élève");
      const [price] = await tx`
        select price_cents from session_prices where session_type_id = ${l.sessionTypeId as string} and center_id = ${l.centerId as string}`;
      const [b] = await tx`
        insert into bookings (coach_id, lesson_id, student_id, status, payment_mode, price_cents, source)
        values (${c.get("coachId")}, ${l.id as string}, ${input.studentId}, 'booked', 'on_site', ${(price?.priceCents as number) ?? 0}, 'coach')
        on conflict (lesson_id, student_id) do update
          set status = 'booked', payment_status = 'pending', cancelled_at = null, cancelled_by = null, late_cancel = false, updated_at = now()
          where bookings.status = 'cancelled'
        returning id, status`;
      if (!b) throw new HTTPException(409, { message: "Cet élève est déjà inscrit" });
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "create", entity: "booking", entityId: b.id as string, after: b });
      return b;
    });
    return c.json(row, 201);
  });

  r.post("/bookings/:id/cancel", async (c) => {
    const id = c.req.param("id");
    await userDb(deps, c, async (tx) => {
      const [b] = await tx`select id from bookings where id = ${id} and coach_id = ${c.get("coachId")}`;
      if (!b) notFound("Réservation");
    });
    return c.json(await cancelBooking(deps, id, "coach"));
  });

  r.patch("/bookings/:id", async (c) => {
    const input = await body(c, attendanceSchema);
    const row = await userDb(deps, c, async (tx) => {
      const [before] = await tx`select id, status from bookings where id = ${c.req.param("id")} and coach_id = ${c.get("coachId")}`;
      if (!before) notFound("Réservation");
      if (before.status === "cancelled" || before.status === "pending_payment") {
        throw new HTTPException(409, { message: "Réservation annulée ou en attente de paiement" });
      }
      const [after] = await tx`
        update bookings set status = ${input.status}, updated_at = now() where id = ${before.id as string} returning id, status`;
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "update", entity: "booking", entityId: before.id as string, before, after });
      return after;
    });
    return c.json(row);
  });

  /** Payment received on site (cash, card terminal) or by transfer. */
  r.post("/bookings/:id/mark-paid", async (c) => {
    const input = await body(c, markPaidSchema);
    const row = await userDb(deps, c, async (tx) => {
      const [b] = await tx`
        select id, price_cents, payment_status from bookings
        where id = ${c.req.param("id")} and coach_id = ${c.get("coachId")} for update`;
      if (!b) notFound("Réservation");
      if (b.paymentStatus === "paid") throw new HTTPException(409, { message: "Déjà payé" });
      await tx`
        insert into payments (coach_id, booking_id, provider, amount_cents, status, paid_at)
        values (${c.get("coachId")}, ${b.id as string}, ${input.method}, ${b.priceCents as number}, 'succeeded', now())`;
      const [after] = await tx`
        update bookings set payment_status = 'paid', updated_at = now() where id = ${b.id as string} returning id, payment_status`;
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "mark_paid", entity: "booking", entityId: b.id as string, after: { method: input.method } });
      return after;
    });
    return c.json(row);
  });

  r.post("/bookings/:id/mark-unpaid", async (c) => {
    const row = await userDb(deps, c, async (tx) => {
      const [b] = await tx`
        select id, payment_mode, payment_status from bookings where id = ${c.req.param("id")} and coach_id = ${c.get("coachId")} for update`;
      if (!b) notFound("Réservation");
      const [online] = await tx`
        select 1 from payments where booking_id = ${b.id as string} and provider in ('stripe', 'fake') and status = 'succeeded'`;
      if (online) throw new HTTPException(409, { message: "Paiement en ligne : rembourse-le en annulant la réservation" });
      await tx`delete from payments where booking_id = ${b.id as string} and provider in ('cash', 'card_on_site', 'transfer')`;
      const [after] = await tx`update bookings set payment_status = 'pending', updated_at = now() where id = ${b.id as string} returning id, payment_status`;
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "mark_unpaid", entity: "booking", entityId: b.id as string });
      return after;
    });
    return c.json(row);
  });

  /** What students still owe: on-site payments for past lessons, no-shows and late cancellations. */
  r.get("/payments/due", async (c) =>
    c.json(
      await userDb(deps, c, (tx) => tx`
        select b.id as booking_id, b.price_cents, b.status, b.late_cancel, b.payment_mode,
               s.id as student_id, s.first_name, s.last_name, s.phone,
               l.id as lesson_id, l.starts_at, ce.name as center_name, st.name as session_name
        from bookings b
        join lessons l on l.id = b.lesson_id
        join students s on s.id = b.student_id
        join centers ce on ce.id = l.center_id
        join session_types st on st.id = l.session_type_id
        where b.coach_id = ${c.get("coachId")} and b.payment_status = 'pending' and b.price_cents > 0
          -- Lessons already started; a late cancellation is due even if the lesson is still to come.
          and ((l.starts_at <= now() and b.status in ('booked', 'attended', 'no_show')) or (b.status = 'cancelled' and b.late_cancel))
          and l.status <> 'cancelled'
        order by l.starts_at desc limit 200`),
    ),
  );

  r.get("/payments", async (c) => {
    const month = /^\d{4}-\d{2}$/.test(c.req.query("month") ?? "") ? c.req.query("month")! : new Date().toISOString().slice(0, 7);
    return c.json(
      await userDb(deps, c, async (tx) => {
        const rows = await tx`
          select p.id, p.provider, p.amount_cents, p.platform_fee_cents, p.status, p.paid_at, p.created_at,
                 s.first_name, s.last_name, st.name as session_name, l.starts_at
          from payments p
          left join bookings b on b.id = p.booking_id
          left join students s on s.id = b.student_id
          left join lessons l on l.id = b.lesson_id
          left join session_types st on st.id = l.session_type_id
          where p.coach_id = ${c.get("coachId")} and p.status in ('succeeded', 'refunded')
            and to_char(coalesce(p.paid_at, p.created_at) at time zone 'Europe/Paris', 'YYYY-MM') = ${month}
          order by coalesce(p.paid_at, p.created_at) desc`;
        const total = rows.filter((r) => r.status === "succeeded").reduce((s, r) => s + (r.amountCents as number) - (r.platformFeeCents as number), 0);
        return { month, totalCents: total, payments: rows };
      }),
    );
  });

  // ---- Stripe Connect onboarding (Express account owned by the coach)
  r.get("/payments/stripe", async (c) => {
    const row = await asSystem(deps.sql, async (tx) => {
      const [coach] = await tx`select stripe_account_id, stripe_charges_enabled from coaches where id = ${c.get("coachId")}`;
      if (coach?.stripeAccountId && !coach.stripeChargesEnabled) {
        const acct = await deps.payments.getAccount(coach.stripeAccountId as string);
        if (acct.chargesEnabled) {
          await tx`update coaches set stripe_charges_enabled = true where id = ${c.get("coachId")}`;
          coach.stripeChargesEnabled = true;
        }
      }
      return coach;
    });
    return c.json({
      provider: deps.payments.id,
      connected: Boolean(row?.stripeAccountId),
      chargesEnabled: Boolean(row?.stripeChargesEnabled),
      platformFeeBp: deps.env.PLATFORM_FEE_BP,
    });
  });

  r.post("/payments/stripe/onboarding", async (c) => {
    const [owner] = await userDb(deps, c, (tx) => tx`select owner_id from coaches where id = ${c.get("coachId")}`);
    if (owner?.ownerId !== c.get("userId")) throw new HTTPException(403, { message: "Seul le coach peut connecter son compte de paiement" });
    const url = await asSystem(deps.sql, async (tx) => {
      const [coach] = await tx`
        select c.stripe_account_id, u.email from coaches c join auth.users u on u.id = c.owner_id where c.id = ${c.get("coachId")} for update of c`;
      let account = coach!.stripeAccountId as string | null;
      if (!account) {
        account = (await deps.payments.createConnectedAccount({ email: (coach!.email as string | null) ?? null, country: "FR" })).accountId;
        await tx`update coaches set stripe_account_id = ${account} where id = ${c.get("coachId")}`;
      }
      const back = `${deps.env.APP_PUBLIC_URL}/payments?stripe=return`;
      const link = await deps.payments.createOnboardingLink(account, back, `${deps.env.APP_PUBLIC_URL}/payments?stripe=refresh`);
      return link.url;
    });
    return c.json({ url });
  });

  /** Share link for a booking, e.g. to send by hand to a student who lost the email. */
  r.get("/bookings/:id/link", async (c) => {
    await userDb(deps, c, async (tx) => {
      const [b] = await tx`select id from bookings where id = ${c.req.param("id")} and coach_id = ${c.get("coachId")}`;
      if (!b) notFound("Réservation");
    });
    return c.json({ url: `${deps.env.APP_PUBLIC_URL}/b/${bookingToken(deps, c.req.param("id"))}` });
  });

  /** Emails the student a link to pay what they owe (online when the coach accepts it). At most once a day per booking. */
  r.post("/bookings/:id/payment-request", async (c) => {
    const id = c.req.param("id");
    await userDb(deps, c, async (tx) => {
      const [b] = await tx`select id from bookings where id = ${id} and coach_id = ${c.get("coachId")}`;
      if (!b) notFound("Réservation");
    });
    const d = await asSystem(deps.sql, (tx) => loadBooking(tx, id));
    if (!d || !isPayableDebt(d)) throw new HTTPException(409, { message: "Rien à payer pour cette réservation" });
    if (!d.email) throw new HTTPException(409, { message: `Pas d'email pour ${d.firstName}` });
    const m = compose("payment_request", d, { firstName: d.firstName, manageUrl: manageUrl(deps, bookingToken(deps, id)) });
    const sent = await sendEmail(deps, {
      coachId: c.get("coachId"),
      kind: "payment_request",
      to: d.email,
      ...m,
      dedupeKey: `payment_request:${id}:${new Date().toISOString().slice(0, 10)}`,
    });
    return c.json({ sent, to: d.email, amountCents: d.priceCents });
  });

  /** Accounting export: one CSV row per payment received or refunded between two days (coach's time zone). */
  r.get("/payments/export", async (c) => {
    const q = exportQuerySchema.parse(c.req.query());
    const rows = await userDb(deps, c, async (tx) => {
      const [coach] = await tx`select timezone from coaches where id = ${c.get("coachId")}`;
      const zone = coach!.timezone as string;
      const from = DateTime.fromISO(q.from, { zone }).startOf("day").toISO()!;
      const to = DateTime.fromISO(q.to, { zone }).endOf("day").toISO()!;
      return tx`
        select coalesce(p.paid_at, p.created_at) as paid_at, p.provider, p.status, p.amount_cents, p.platform_fee_cents,
               s.first_name, s.last_name, st.name as session_name, ce.name as center_name, l.starts_at
        from payments p
        left join bookings b on b.id = p.booking_id
        left join students s on s.id = b.student_id
        left join lessons l on l.id = b.lesson_id
        left join session_types st on st.id = l.session_type_id
        left join centers ce on ce.id = l.center_id
        where p.coach_id = ${c.get("coachId")} and p.status in ('succeeded', 'refunded')
          and coalesce(p.paid_at, p.created_at) between ${from} and ${to}
        order by coalesce(p.paid_at, p.created_at)`;
    });
    const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const euros = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
    const lines = [
      ["Date", "Élève", "Séance", "Centre", "Date du cours", "Moyen", "Statut", "Montant (€)", "Commission (€)", "Net (€)"].map(cell).join(";"),
      ...rows.map((r) =>
        [
          (r.paidAt as Date).toISOString().slice(0, 10),
          `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim(),
          r.sessionName,
          r.centerName,
          r.startsAt ? (r.startsAt as Date).toISOString().slice(0, 10) : "",
          ({ cash: "Espèces", card_on_site: "CB sur place", transfer: "Virement" } as Record<string, string>)[r.provider as string] ?? "En ligne",
          r.status === "refunded" ? "Remboursé" : "Payé",
          euros(r.amountCents as number),
          euros(r.platformFeeCents as number),
          euros((r.amountCents as number) - (r.platformFeeCents as number)),
        ]
          .map(cell)
          .join(";"),
      ),
    ];
    const total = rows.filter((r) => r.status === "succeeded").reduce((s, r) => s + (r.amountCents as number) - (r.platformFeeCents as number), 0);
    if (c.req.query("format") === "json") return c.json({ rows: rows.length, totalCents: total, totalLabel: formatEuros(total) });
    c.header("content-type", "text/csv; charset=utf-8");
    c.header("content-disposition", `attachment; filename="paiements-${q.from}-${q.to}.csv"`);
    return c.body(`\uFEFF${lines.join("\r\n")}\r\n`);
  });

  return r;
}
