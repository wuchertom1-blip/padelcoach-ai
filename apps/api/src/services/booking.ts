import {
  type PaymentMode,
  type PublicBookingInput,
  cancellationTerms,
  computeFreeSlots,
  platformFee,
  resolvePaymentMode,
} from "@padelcoach/core";
import type { PaymentEvent } from "@padelcoach/integrations";
import { HTTPException } from "hono/http-exception";
import type { Deps } from "../context.js";
import { sign, verifySigned } from "../crypto.js";
import { type Tx, asSystem, iso } from "../db.js";
import { loadScheduling } from "../scheduling.js";
import { syncLessonToCalendar } from "./calendar-sync.js";
import { type LessonInfo, compose, formatWhen, lessonIcs, manageUrl, sendEmail } from "./notify.js";

/** Expired holds get a short grace period so a payment finishing at the last second is not lost. */
export const HOLD_GRACE_MINUTES = 5;

// ---------------------------------------------------------------------------
// Manage links: the student gets a signed link instead of needing an account.
// ---------------------------------------------------------------------------
export function bookingToken(deps: Deps, bookingId: string): string {
  return sign(`b:${bookingId}`, deps.env.TOKEN_ENCRYPTION_KEY);
}

export function readBookingToken(deps: Deps, token: string): string | null {
  const v = verifySigned(token, deps.env.TOKEN_ENCRYPTION_KEY);
  return v?.startsWith("b:") ? v.slice(2) : null;
}

// ---------------------------------------------------------------------------
// Shared lookups
// ---------------------------------------------------------------------------
export interface BookingDetail extends LessonInfo {
  bookingId: string;
  coachId: string;
  coachSlug: string;
  lessonId: string;
  lessonStatus: string;
  centerId: string;
  sessionTypeId: string;
  studentId: string;
  firstName: string;
  lastName: string;
  email: string | null;
  status: string;
  paymentMode: PaymentMode;
  paymentStatus: string;
  holdExpiresAt: string | null;
  lateCancel: boolean;
  cancelFreeHours: number;
  checkoutUrl: string | null;
}

export async function loadBooking(tx: Tx, bookingId: string): Promise<BookingDetail | null> {
  const [r] = await tx`
    select b.id as booking_id, b.coach_id, c.slug as coach_slug, c.display_name as coach_name, c.timezone, c.cancel_free_hours,
           b.lesson_id, l.status as lesson_status, l.starts_at, l.ends_at, l.center_id, l.session_type_id,
           ce.name as center_name, ce.address as center_address, st.name as session_name,
           b.student_id, s.first_name, s.last_name, s.email,
           b.status, b.payment_mode, b.payment_status, b.price_cents, b.hold_expires_at, b.late_cancel,
           (select p.checkout_url from payments p where p.booking_id = b.id and p.status = 'pending'
             order by p.created_at desc limit 1) as checkout_url
    from bookings b
    join lessons l on l.id = b.lesson_id
    join coaches c on c.id = b.coach_id
    join centers ce on ce.id = l.center_id
    join session_types st on st.id = l.session_type_id
    join students s on s.id = b.student_id
    where b.id = ${bookingId}`;
  if (!r) return null;
  return {
    bookingId: r.bookingId as string,
    coachId: r.coachId as string,
    coachSlug: r.coachSlug as string,
    coachName: r.coachName as string,
    timezone: r.timezone as string,
    cancelFreeHours: r.cancelFreeHours as number,
    lessonId: r.lessonId as string,
    lessonStatus: r.lessonStatus as string,
    startsAt: iso(r.startsAt),
    endsAt: iso(r.endsAt),
    centerId: r.centerId as string,
    sessionTypeId: r.sessionTypeId as string,
    centerName: r.centerName as string,
    centerAddress: r.centerAddress as string,
    sessionName: r.sessionName as string,
    studentId: r.studentId as string,
    firstName: r.firstName as string,
    lastName: r.lastName as string,
    email: (r.email as string | null) ?? null,
    status: r.status as string,
    paymentMode: r.paymentMode as PaymentMode,
    paymentStatus: r.paymentStatus as string,
    priceCents: r.priceCents as number,
    holdExpiresAt: r.holdExpiresAt ? iso(r.holdExpiresAt) : null,
    lateCancel: r.lateCancel as boolean,
    checkoutUrl: (r.checkoutUrl as string | null) ?? null,
  };
}

export async function coachEmail(deps: Deps, coachId: string): Promise<string | null> {
  const [r] = await deps.sql`
    select u.email from coaches c join auth.users u on u.id = c.owner_id where c.id = ${coachId}`;
  return (r?.email as string | null) ?? null;
}

function conflict(message: string): never {
  throw new HTTPException(409, { message });
}

// ---------------------------------------------------------------------------
// Public booking
// ---------------------------------------------------------------------------
export interface BookingResult {
  bookingId: string;
  lessonId: string;
  status: string;
  paymentMode: PaymentMode;
  checkoutUrl: string | null;
  manageToken: string;
}

/**
 * Books a new lesson (free slot) or a seat in an existing group lesson.
 * The coach row is locked for the whole transaction, so two students can never take the same slot;
 * the exclusion constraint on lessons is the last line of defence.
 */
export async function createPublicBooking(
  deps: Deps,
  slug: string,
  input: PublicBookingInput,
  idempotencyKey: string | null,
  now = new Date(),
  /** Booked through WhatsApp by a known student (no contact form). */
  via?: { source: "whatsapp"; studentId: string },
): Promise<BookingResult> {
  const nowIso = now.toISOString();
  const result = await asSystem(deps.sql, async (tx) => {
    const [coach] = await tx`
      select id, timezone, min_notice_minutes, booking_hold_minutes, booking_horizon_days, stripe_account_id, stripe_charges_enabled
      from coaches where slug = ${slug} for update`;
    if (!coach) throw new HTTPException(404, { message: "Coach introuvable" });
    const coachId = coach.id as string;
    const idemKey = idempotencyKey ? `${coachId}:${idempotencyKey}` : null;

    if (idemKey) {
      const [prev] = await tx`select id from bookings where idempotency_key = ${idemKey}`;
      if (prev) return { replay: true as const, bookingId: prev.id as string };
    }

    const [center] = await tx`
      select id, name, payment_rule from centers where id = ${input.centerId} and coach_id = ${coachId} and archived_at is null`;
    if (!center) throw new HTTPException(404, { message: "Centre introuvable" });
    const [st] = await tx`
      select st.id, st.name, st.duration_minutes, st.max_students, sp.price_cents
      from session_types st join session_prices sp on sp.session_type_id = st.id and sp.center_id = ${input.centerId}
      where st.id = ${input.sessionTypeId} and st.coach_id = ${coachId} and st.archived_at is null`;
    if (!st) throw new HTTPException(404, { message: "Ce cours n'est pas proposé dans ce centre" });

    const startMs = Date.parse(input.startsAt);
    if (startMs > now.getTime() + (coach.bookingHorizonDays as number) * 86_400_000) {
      throw new HTTPException(400, { message: "Ce créneau est trop loin dans le futur" });
    }
    if (startMs < now.getTime() + (coach.minNoticeMinutes as number) * 60_000) {
      conflict("Il est trop tard pour réserver ce créneau");
    }

    let lessonId: string;
    if (input.lessonId) {
      const [lesson] = await tx`
        select id, starts_at from lessons
        where id = ${input.lessonId} and coach_id = ${coachId} and session_type_id = ${input.sessionTypeId}
          and center_id = ${input.centerId} and status in ('scheduled', 'confirmed')
        for update`;
      if (!lesson) throw new HTTPException(404, { message: "Cours introuvable" });
      if (iso(lesson.startsAt) !== new Date(startMs).toISOString()) conflict("Ce cours a changé d'horaire");
      const [{ n }] = (await tx`
        select count(*)::int as n from bookings where lesson_id = ${input.lessonId} and status <> 'cancelled'`) as unknown as [{ n: number }];
      if (n >= (st.maxStudents as number)) conflict("Ce cours est complet");
      lessonId = lesson.id as string;
    } else {
      const endsAt = new Date(startMs + (st.durationMinutes as number) * 60_000).toISOString();
      const data = await loadScheduling(tx, coachId, input.startsAt, endsAt);
      const sessionType = data.sessionTypes.find((s) => s.id === input.sessionTypeId)!;
      const slots = computeFreeSlots({
        from: input.startsAt,
        to: endsAt,
        centers: data.centers,
        rules: data.rules,
        exceptions: data.exceptions,
        sessionType,
        lessons: data.lessons,
        externalEvents: data.externalEvents,
        travelTimes: data.travelTimes,
        defaultTravelMinutes: data.coach.defaultTravelMinutes,
        centerId: input.centerId,
        now: nowIso,
        minNoticeMinutes: data.coach.minNoticeMinutes,
      });
      if (!slots.some((s) => Date.parse(s.startsAt) === startMs)) conflict("Ce créneau n'est plus disponible");
      const [lesson] = await tx`
        insert into lessons (coach_id, center_id, session_type_id, starts_at, ends_at, created_by)
        values (${coachId}, ${input.centerId}, ${input.sessionTypeId}, ${new Date(startMs).toISOString()}, ${endsAt}, 'booking')
        returning id`;
      lessonId = lesson!.id as string;
    }

    const s = input.student;
    let studentId: string;
    if (via) {
      studentId = via.studentId;
    } else {
      const [student] = await tx`
        insert into students (first_name, last_name, email, phone)
        values (${s.firstName}, ${s.lastName}, ${s.email}, ${s.phone})
        on conflict ((lower(email))) where email is not null
          do update set phone = coalesce(students.phone, excluded.phone)
        returning id`;
      studentId = student!.id as string;
    }
    await tx`
      insert into coach_students (coach_id, student_id, whatsapp_consent_at)
      values (${coachId}, ${studentId}, ${input.whatsappConsent || via ? nowIso : null})
      on conflict (coach_id, student_id) do update
        set whatsapp_consent_at = coalesce(coach_students.whatsapp_consent_at, excluded.whatsapp_consent_at)`;

    const onlineAvailable = Boolean(coach.stripeAccountId && coach.stripeChargesEnabled);
    const mode = resolvePaymentMode(center.paymentRule as never, input.paymentChoice, onlineAvailable);
    const status = mode === "in_app" ? "pending_payment" : "booked";
    const hold = mode === "in_app" ? new Date(now.getTime() + (coach.bookingHoldMinutes as number) * 60_000) : null;
    const price = st.priceCents as number;

    const [existing] = await tx`select id, status from bookings where lesson_id = ${lessonId} and student_id = ${studentId} for update`;
    let bookingId: string;
    if (existing && existing.status !== "cancelled") conflict("Tu es déjà inscrit à ce cours");
    if (existing) {
      bookingId = existing.id as string;
      await tx`
        update bookings set status = ${status}, payment_mode = ${mode}, payment_status = 'pending', price_cents = ${price},
          hold_expires_at = ${hold}, cancelled_at = null, cancelled_by = null, late_cancel = false,
          source = ${via?.source ?? "public_link"}, idempotency_key = ${idemKey}, updated_at = now()
        where id = ${bookingId}`;
    } else {
      const [b] = await tx`
        insert into bookings (coach_id, lesson_id, student_id, status, payment_mode, payment_status, price_cents,
                              hold_expires_at, source, idempotency_key)
        values (${coachId}, ${lessonId}, ${studentId}, ${status}, ${mode}, 'pending', ${price}, ${hold}, ${via?.source ?? "public_link"}, ${idemKey})
        returning id`;
      bookingId = b!.id as string;
    }
    await tx`
      update waitlist_entries set status = 'booked'
      where student_id = ${studentId} and coach_id = ${coachId} and status in ('waiting', 'notified')
        and day = (${new Date(startMs).toISOString()}::timestamptz at time zone ${coach.timezone as string})::date`;

    let checkoutUrl: string | null = null;
    if (mode === "in_app") {
      const token = bookingToken(deps, bookingId);
      const checkout = await deps.payments.createCheckout({
        connectedAccountId: coach.stripeAccountId as string,
        amountCents: price,
        platformFeeCents: platformFee(price, deps.env.PLATFORM_FEE_BP),
        description: `${st.name as string} · ${formatWhen(new Date(startMs).toISOString(), coach.timezone as string)} · ${center.name as string}`,
        customerEmail: s.email || undefined,
        successUrl: `${manageUrl(deps, token)}?paid=1`,
        cancelUrl: manageUrl(deps, token),
        expiresAt: hold!.getTime(),
        metadata: { bookingId, coachId },
      });
      await tx`
        insert into payments (coach_id, booking_id, provider, amount_cents, platform_fee_cents, status, checkout_id, checkout_url)
        values (${coachId}, ${bookingId}, ${deps.payments.id}, ${price}, ${platformFee(price, deps.env.PLATFORM_FEE_BP)},
                'pending', ${checkout.id}, ${checkout.url})`;
      checkoutUrl = checkout.url;
    }
    return { replay: false as const, bookingId, lessonId, status, mode, checkoutUrl, createdLesson: !input.lessonId };
  });

  if (result.replay) {
    const b = await asSystem(deps.sql, (tx) => loadBooking(tx, result.bookingId));
    return {
      bookingId: b!.bookingId,
      lessonId: b!.lessonId,
      status: b!.status,
      paymentMode: b!.paymentMode,
      checkoutUrl: b!.status === "pending_payment" ? b!.checkoutUrl : null,
      manageToken: bookingToken(deps, b!.bookingId),
    };
  }

  const token = bookingToken(deps, result.bookingId);
  const detail = await asSystem(deps.sql, (tx) => loadBooking(tx, result.bookingId));
  if (detail?.email) {
    if (result.status === "booked") {
      await notifyBooked(deps, detail);
    } else {
      const m = compose("booking_pending_payment", detail, { firstName: detail.firstName, payUrl: result.checkoutUrl!, manageUrl: manageUrl(deps, token) });
      await sendEmail(deps, { coachId: detail.coachId, kind: "booking_pending_payment", to: detail.email, ...m, dedupeKey: `pending:${result.bookingId}:${Date.now()}` });
    }
  }
  if (result.createdLesson) await syncLessonToCalendar(deps, detail!.coachId, result.lessonId);

  return {
    bookingId: result.bookingId,
    lessonId: result.lessonId,
    status: result.status,
    paymentMode: result.mode,
    checkoutUrl: result.checkoutUrl,
    manageToken: token,
  };
}

/** Confirmation for the student (with .ics) and a heads-up for the coach. */
async function notifyBooked(deps: Deps, d: BookingDetail, kind: "booking_confirmed" | "payment_received" = "booking_confirmed") {
  const url = manageUrl(deps, bookingToken(deps, d.bookingId));
  if (d.email) {
    const m = compose(kind, d, { firstName: d.firstName, manageUrl: url });
    await sendEmail(deps, {
      coachId: d.coachId,
      kind,
      to: d.email,
      ...m,
      dedupeKey: `${kind}:${d.bookingId}:${d.startsAt}`,
      ics: lessonIcs(d.lessonId, d),
    });
  }
  const coachTo = await coachEmail(deps, d.coachId);
  if (coachTo) {
    const m = compose("coach_new_booking", d, { studentName: `${d.firstName} ${d.lastName}`.trim() });
    await sendEmail(deps, { coachId: d.coachId, kind: "coach_new_booking", to: coachTo, ...m, dedupeKey: `coach_new:${d.bookingId}:${d.startsAt}` });
  }
}

// ---------------------------------------------------------------------------
// Cancellation
// ---------------------------------------------------------------------------
export interface CancelResult {
  alreadyCancelled: boolean;
  late: boolean;
  refunded: boolean;
  lessonCancelled: boolean;
}

/**
 * Cancels one booking. Student cancellations after the free window are "late": the lesson stays due
 * (no refund, on-site payment still owed). Coach and system cancellations always refund.
 * When the last student leaves, the lesson is cancelled so the slot opens again.
 */
export async function cancelBooking(
  deps: Deps,
  bookingId: string,
  by: "student" | "coach" | "system",
  now = new Date(),
): Promise<CancelResult> {
  const res = await asSystem(deps.sql, async (tx) => {
    const [b] = await tx`
      select b.id, b.coach_id, b.lesson_id, b.status, b.payment_status, l.starts_at, l.status as lesson_status, c.cancel_free_hours
      from bookings b join lessons l on l.id = b.lesson_id join coaches c on c.id = b.coach_id
      where b.id = ${bookingId} for update of b`;
    if (!b) throw new HTTPException(404, { message: "Réservation introuvable" });
    if (b.status === "cancelled") return { alreadyCancelled: true, late: false, refunded: false, lessonCancelled: false };
    if (by === "student" && (b.startsAt as Date).getTime() <= now.getTime()) conflict("Le cours a déjà commencé");
    if (by === "student" && b.status !== "booked" && b.status !== "pending_payment") conflict("Cette réservation ne peut plus être annulée");

    const terms = cancellationTerms(iso(b.startsAt), now.toISOString(), b.cancelFreeHours as number);
    const late = by === "student" && !terms.free && b.status === "booked";
    let refunded = false;
    if (b.paymentStatus === "paid" && !late) {
      const pays = await tx`
        select id, provider, payment_intent_id from payments where booking_id = ${bookingId} and status = 'succeeded'`;
      for (const p of pays) {
        if ((p.provider === "stripe" || p.provider === "fake") && p.paymentIntentId) {
          await deps.payments.refund(p.paymentIntentId as string);
        }
        await tx`update payments set status = 'refunded' where id = ${p.id as string}`;
      }
      refunded = true;
    }
    await tx`update payments set status = 'expired' where booking_id = ${bookingId} and status = 'pending'`;
    const paymentStatus = refunded ? "refunded" : b.paymentStatus === "pending" && !late ? "waived" : (b.paymentStatus as string);
    await tx`
      update bookings set status = 'cancelled', cancelled_at = ${now.toISOString()}, cancelled_by = ${by}, late_cancel = ${late},
        hold_expires_at = null, payment_status = ${paymentStatus}, updated_at = now()
      where id = ${bookingId}`;

    const [{ n }] = (await tx`
      select count(*)::int as n from bookings where lesson_id = ${b.lessonId as string} and status <> 'cancelled'`) as unknown as [{ n: number }];
    let lessonCancelled = false;
    if (n === 0 && (b.lessonStatus === "scheduled" || b.lessonStatus === "confirmed")) {
      await tx`update lessons set status = 'cancelled', cancel_reason = 'Plus aucun élève inscrit' where id = ${b.lessonId as string}`;
      lessonCancelled = true;
    }
    await tx`
      insert into audit_logs (coach_id, actor_kind, action, entity, entity_id, after)
      values (${b.coachId as string}, ${by === "coach" ? "human" : "system"}, 'cancel', 'booking', ${bookingId},
              ${tx.json({ by, late, refunded, lessonCancelled })})`;
    return { alreadyCancelled: false, late, refunded, lessonCancelled };
  });
  if (res.alreadyCancelled) return res;

  const d = await asSystem(deps.sql, (tx) => loadBooking(tx, bookingId));
  if (d) {
    if (d.email) {
      const m = compose("booking_cancelled", d, { firstName: d.firstName, late: res.late, refunded: res.refunded });
      await sendEmail(deps, { coachId: d.coachId, kind: "booking_cancelled", to: d.email, ...m, dedupeKey: `cancelled:${bookingId}:${now.getTime()}`, ics: lessonIcs(d.lessonId, d, true) });
    }
    if (by === "student") {
      const coachTo = await coachEmail(deps, d.coachId);
      if (coachTo) {
        const m = compose("coach_cancellation", d, { studentName: `${d.firstName} ${d.lastName}`.trim(), late: res.late });
        await sendEmail(deps, { coachId: d.coachId, kind: "coach_cancellation", to: coachTo, ...m, dedupeKey: `coach_cancel:${bookingId}:${now.getTime()}` });
      }
    }
    if (res.lessonCancelled) await syncLessonToCalendar(deps, d.coachId, d.lessonId);
    if (by !== "coach" && d.startsAt > now.toISOString()) await notifyWaitlist(deps, d);
  }
  return res;
}

/** Coach (or the minimum-students check) cancels a whole lesson: every student is refunded and told. */
export async function cancelLesson(
  deps: Deps,
  coachId: string,
  lessonId: string,
  by: "coach" | "system",
  reason: string | null,
  actorId: string | null = null,
): Promise<{ cancelledBookings: number }> {
  const bookingIds = await asSystem(deps.sql, async (tx) => {
    const [l] = await tx`select id, status from lessons where id = ${lessonId} and coach_id = ${coachId} for update`;
    if (!l) throw new HTTPException(404, { message: "Cours introuvable" });
    if (l.status === "cancelled" || l.status === "completed") return null;
    const rows = await tx`select id from bookings where lesson_id = ${lessonId} and status <> 'cancelled'`;
    return rows.map((r) => r.id as string);
  });
  if (bookingIds === null) return { cancelledBookings: 0 };

  // Each booking keeps its own refund logic; emails are the "lesson cancelled" kind.
  const details: BookingDetail[] = [];
  for (const id of bookingIds) {
    const res = await asSystem(deps.sql, async (tx) => {
      const [b] = await tx`select payment_status, status from bookings where id = ${id} for update`;
      if (!b || b.status === "cancelled") return null;
      let refunded = false;
      if (b.paymentStatus === "paid") {
        const pays = await tx`select id, provider, payment_intent_id from payments where booking_id = ${id} and status = 'succeeded'`;
        for (const p of pays) {
          if ((p.provider === "stripe" || p.provider === "fake") && p.paymentIntentId) await deps.payments.refund(p.paymentIntentId as string);
          await tx`update payments set status = 'refunded' where id = ${p.id as string}`;
        }
        refunded = true;
      }
      await tx`update payments set status = 'expired' where booking_id = ${id} and status = 'pending'`;
      await tx`
        update bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = ${by}, hold_expires_at = null,
          payment_status = ${refunded ? "refunded" : b.paymentStatus === "pending" ? "waived" : (b.paymentStatus as string)}, updated_at = now()
        where id = ${id}`;
      return refunded;
    });
    if (res === null) continue;
    const d = await asSystem(deps.sql, (tx) => loadBooking(tx, id));
    if (d) details.push(Object.assign(d, { refundedNow: res }));
  }
  await asSystem(deps.sql, async (tx) => {
    await tx`update lessons set status = 'cancelled', cancel_reason = ${reason} where id = ${lessonId} and status <> 'cancelled'`;
    await tx`
      insert into audit_logs (coach_id, actor_profile_id, actor_kind, action, entity, entity_id, after)
      values (${coachId}, ${actorId}, ${by === "coach" ? "human" : "system"}, 'cancel', 'lesson', ${lessonId},
              ${tx.json({ reason, bookings: details.length })})`;
  });
  const bookUrl = details[0] ? `${deps.env.APP_PUBLIC_URL}/c/${details[0].coachSlug}` : undefined;
  for (const d of details) {
    if (!d.email) continue;
    const m = compose("lesson_cancelled", d, {
      firstName: d.firstName,
      reason: reason ?? undefined,
      refunded: (d as BookingDetail & { refundedNow?: boolean }).refundedNow,
      bookUrl,
    });
    await sendEmail(deps, { coachId, kind: "lesson_cancelled", to: d.email, ...m, dedupeKey: `lesson_cancelled:${d.bookingId}:${lessonId}`, ics: lessonIcs(lessonId, d, true) });
  }
  await syncLessonToCalendar(deps, coachId, lessonId);
  return { cancelledBookings: details.length };
}

// ---------------------------------------------------------------------------
// Waitlist
// ---------------------------------------------------------------------------
/** A slot opened up: every student waiting for that day (and center) gets one email. First to book wins. */
export async function notifyWaitlist(deps: Deps, freed: BookingDetail): Promise<number> {
  const entries = await asSystem(deps.sql, (tx) => tx`
    update waitlist_entries w set status = 'notified', notified_at = now()
    from students s
    where s.id = w.student_id and w.coach_id = ${freed.coachId} and w.status = 'waiting'
      and w.student_id <> ${freed.studentId}
      and w.day = (${freed.startsAt}::timestamptz at time zone ${freed.timezone})::date
      and (w.center_id is null or w.center_id = ${freed.centerId})
    returning w.id, w.session_type_id, s.email, s.first_name`);
  let sent = 0;
  for (const e of entries) {
    if (!e.email) continue;
    const day = freed.startsAt.slice(0, 10);
    const bookUrl = `${deps.env.APP_PUBLIC_URL}/c/${freed.coachSlug}?type=${e.sessionTypeId as string}&day=${day}`;
    const m = compose("waitlist_slot", freed, { firstName: e.firstName as string, bookUrl });
    if (await sendEmail(deps, { coachId: freed.coachId, kind: "waitlist_slot", to: e.email as string, ...m, dedupeKey: `waitlist:${e.id as string}` })) sent++;
  }
  return sent;
}

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------
/** Same code path for real Stripe webhooks and the sandbox checkout page. Idempotent. */
export async function handlePaymentEvent(deps: Deps, event: PaymentEvent): Promise<string> {
  if (event.type === "account.updated") {
    await deps.sql`update coaches set stripe_charges_enabled = ${event.chargesEnabled} where stripe_account_id = ${event.accountId}`;
    return "account";
  }
  if (event.type === "ignored") return "ignored";

  if (event.type === "checkout.expired") {
    const [p] = await deps.sql`select booking_id, status from payments where checkout_id = ${event.checkoutId}`;
    if (!p) return "unknown";
    await deps.sql`update payments set status = 'expired' where checkout_id = ${event.checkoutId} and status = 'pending'`;
    const [b] = await deps.sql`select status from bookings where id = ${p.bookingId as string}`;
    if (b?.status === "pending_payment") await cancelBooking(deps, p.bookingId as string, "system");
    return "expired";
  }

  // checkout.completed
  const outcome = await asSystem(deps.sql, async (tx) => {
    const [p] = await tx`select id, booking_id, status from payments where checkout_id = ${event.checkoutId} for update`;
    if (!p) return "unknown" as const;
    if (p.status === "succeeded" || p.status === "refunded") return "duplicate" as const;
    await tx`
      update payments set status = 'succeeded', payment_intent_id = ${event.paymentIntentId}, paid_at = now()
      where id = ${p.id as string}`;
    const [b] = await tx`select id, status, payment_status from bookings where id = ${p.bookingId as string} for update`;
    if (b && (b.status === "pending_payment" || b.status === "booked")) {
      await tx`
        update bookings set status = 'booked', payment_status = 'paid', hold_expires_at = null, updated_at = now()
        where id = ${b.id as string}`;
      return "paid" as const;
    }
    // A debt paid online after the lesson (payment request sent by the coach or the admin agent).
    if (b && b.paymentStatus === "pending" && ["attended", "no_show", "cancelled"].includes(b.status as string)) {
      await tx`update bookings set payment_status = 'paid', updated_at = now() where id = ${b.id as string}`;
      return "debt_paid" as const;
    }
    // The hold expired and the seat was released before the money arrived: give it back.
    if (event.paymentIntentId) await deps.payments.refund(event.paymentIntentId);
    await tx`update payments set status = 'refunded' where id = ${p.id as string}`;
    return "refunded_late" as const;
  });
  if (outcome === "paid") {
    const [p] = await deps.sql`select booking_id from payments where checkout_id = ${event.checkoutId}`;
    const d = await asSystem(deps.sql, (tx) => loadBooking(tx, p!.bookingId as string));
    if (d) await notifyBooked(deps, d, "payment_received");
  }
  return outcome;
}

/** Money still owed for a lesson that took place (or a late cancellation), payable online. */
export function isPayableDebt(d: Pick<BookingDetail, "status" | "paymentStatus" | "priceCents" | "lateCancel">): boolean {
  return (
    d.paymentStatus === "pending" &&
    d.priceCents > 0 &&
    (d.status === "attended" || d.status === "no_show" || d.status === "booked" || (d.status === "cancelled" && d.lateCancel))
  );
}

/** A new checkout for a booking still on hold (the first link was closed or expired on Stripe's side). */
export async function retryCheckout(deps: Deps, bookingId: string, now = new Date()): Promise<string> {
  return asSystem(deps.sql, async (tx) => {
    const d = await loadBooking(tx, bookingId);
    if (!d) throw new HTTPException(404, { message: "Réservation introuvable" });
    const debt = isPayableDebt(d);
    if (d.status !== "pending_payment" && !debt) conflict("Cette réservation n'attend pas de paiement");
    if (d.checkoutUrl) return d.checkoutUrl;
    const [coach] = await tx`select stripe_account_id, stripe_charges_enabled, booking_hold_minutes from coaches where id = ${d.coachId}`;
    if (debt && !coach!.stripeChargesEnabled) conflict("Le paiement en ligne n'est pas activé : règle ton coach sur place");
    const expiresAt = Math.max(
      d.holdExpiresAt ? Date.parse(d.holdExpiresAt) : 0,
      now.getTime() + (coach!.bookingHoldMinutes as number) * 60_000,
    );
    if (!debt) await tx`update bookings set hold_expires_at = ${new Date(expiresAt).toISOString()} where id = ${bookingId}`;
    const token = bookingToken(deps, bookingId);
    const fee = platformFee(d.priceCents, deps.env.PLATFORM_FEE_BP);
    const checkout = await deps.payments.createCheckout({
      connectedAccountId: coach!.stripeAccountId as string,
      amountCents: d.priceCents,
      platformFeeCents: fee,
      description: `${d.sessionName} · ${formatWhen(d.startsAt, d.timezone)} · ${d.centerName}`,
      customerEmail: d.email ?? "",
      successUrl: `${manageUrl(deps, token)}?paid=1`,
      cancelUrl: manageUrl(deps, token),
      expiresAt,
      metadata: { bookingId, coachId: d.coachId },
    });
    await tx`
      insert into payments (coach_id, booking_id, provider, amount_cents, platform_fee_cents, status, checkout_id, checkout_url)
      values (${d.coachId}, ${bookingId}, ${deps.payments.id}, ${d.priceCents}, ${fee}, 'pending', ${checkout.id}, ${checkout.url})`;
    return checkout.url;
  });
}
