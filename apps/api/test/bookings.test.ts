import { randomUUID } from "node:crypto";
import { DateTime } from "luxon";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runJobs } from "../src/services/jobs.js";
import { setupTestApp } from "./helpers.js";

const t = setupTestApp();
let coach: Awaited<ReturnType<typeof t.createUser>>;
let slug: string;
let clubPay: string; // in_app
let clubSite: string; // on_site
let solo: string;
let group: string;

const ZONE = "Europe/Paris";
/** A day 5 days ahead, at a given local time, as ISO UTC. */
const at = (daysAhead: number, hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return DateTime.now().setZone(ZONE).plus({ days: daysAhead }).set({ hour: h, minute: m, second: 0, millisecond: 0 }).toUTC().toISO()!;
};
const dayOf = (isoUtc: string) => DateTime.fromISO(isoUtc).setZone(ZONE).toISODate()!;

let n = 0;
const student = (tag = "") => ({
  firstName: `Élève${tag}`,
  lastName: `Test${++n}`,
  email: `eleve${n}${tag}-${randomUUID().slice(0, 6)}@example.com`.toLowerCase(),
  phone: "+33 6 12 34 56 78",
});

const book = (body: Record<string, unknown>, key?: string) =>
  t.pub("POST", `/public/coaches/${slug}/bookings`, { consent: true, ...body }, key ? { "idempotency-key": key } : {});

const checkoutId = (url: string) => url.split("/").pop()!;

beforeAll(async () => {
  coach = await t.createUser({ coach: true });
  slug = (await coach.call("GET", "/v1/me")).body.coaches[0].slug;
  clubPay = (await coach.call("POST", "/v1/centers", { name: "Club Pay", paymentRule: "in_app" })).body.id;
  clubSite = (await coach.call("POST", "/v1/centers", { name: "Club Site", paymentRule: "on_site" })).body.id;
  solo = (
    await coach.call("POST", "/v1/session-types", {
      name: "Individuel 1h",
      durationMinutes: 60,
      prices: [
        { centerId: clubPay, priceCents: 5000 },
        { centerId: clubSite, priceCents: 4500 },
      ],
    })
  ).body.id;
  group = (
    await coach.call("POST", "/v1/session-types", {
      name: "Collectif",
      durationMinutes: 90,
      minStudents: 2,
      maxStudents: 3,
      confirmHoursBefore: 24,
      prices: [{ centerId: clubSite, priceCents: 2000 }],
    })
  ).body.id;
  const today = DateTime.now().setZone(ZONE).toISODate()!;
  await coach.call("POST", "/v1/availability-rules", { centerId: clubSite, weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: "08:00", endTime: "14:00", validFrom: today });
  await coach.call("POST", "/v1/availability-rules", { centerId: clubPay, weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: "15:00", endTime: "21:00", validFrom: today });
});

afterAll(() => t.close());

describe("public coach page", () => {
  it("shows centers, sessions with prices, and nothing private", async () => {
    const r = await t.pub("GET", `/public/coaches/${slug}`);
    expect(r.status).toBe(200);
    expect(r.body.coach.slug).toBe(slug);
    expect(r.body.coach.id).toBeUndefined();
    expect(r.body.coach.stripeAccountId).toBeUndefined();
    expect(r.body.centers).toHaveLength(2);
    expect(r.body.sessionTypes.map((s: { name: string }) => s.name)).toEqual(["Individuel 1h", "Collectif"]);
    expect((await t.pub("GET", "/public/coaches/nobody-here")).status).toBe(404);
  });

  it("lists free slots within the booking horizon only", async () => {
    const r = await t.pub("GET", `/public/coaches/${slug}/slots?sessionTypeId=${solo}&from=${at(5, "00:00")}&to=${at(6, "00:00")}`);
    expect(r.status).toBe(200);
    expect(r.body.slots.some((s: { startsAt: string }) => s.startsAt === new Date(at(5, "10:00")).toISOString())).toBe(true);
    const far = await t.pub("GET", `/public/coaches/${slug}/slots?sessionTypeId=${solo}&from=${at(60, "00:00")}&to=${at(61, "00:00")}`);
    expect(far.body.slots).toHaveLength(0);
  });
});

describe("booking with payment on site", () => {
  it("books, emails the student and the coach, and the slot disappears", async () => {
    const s = student("site");
    const r = await book({ sessionTypeId: solo, centerId: clubSite, startsAt: at(5, "10:00"), student: s });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: "booked", paymentMode: "on_site", checkoutUrl: null });
    expect(r.body.manageToken).toBeTruthy();

    const mails = t.email.to(s.email);
    expect(mails[0]?.subject).toMatch(/Réservation confirmée/);
    expect(mails[0]?.attachments?.[0]?.content).toContain("BEGIN:VCALENDAR");
    expect(t.email.outbox.some((m) => m.subject.startsWith("Nouvelle réservation"))).toBe(true);

    const slots = await t.pub("GET", `/public/coaches/${slug}/slots?sessionTypeId=${solo}&centerId=${clubSite}&from=${at(5, "00:00")}&to=${at(6, "00:00")}`);
    expect(slots.body.slots.some((x: { startsAt: string }) => x.startsAt === new Date(at(5, "10:00")).toISOString())).toBe(false);

    const students = await coach.call("GET", "/v1/students");
    expect(students.body.some((x: { lastName: string }) => x.lastName === s.lastName)).toBe(true);
  });

  it("refuses a slot that is not offered", async () => {
    const r = await book({ sessionTypeId: solo, centerId: clubSite, startsAt: at(5, "22:00"), student: student() });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/plus disponible/);
  });

  it("requires consent", async () => {
    const r = await t.pub("POST", `/public/coaches/${slug}/bookings`, { sessionTypeId: solo, centerId: clubSite, startsAt: at(5, "12:00"), student: student() });
    expect(r.status).toBe(400);
  });

  it("gives the slot to exactly one of two simultaneous students", async () => {
    const results = await Promise.all([
      book({ sessionTypeId: solo, centerId: clubSite, startsAt: at(6, "09:00"), student: student("a") }),
      book({ sessionTypeId: solo, centerId: clubSite, startsAt: at(6, "09:00"), student: student("b") }),
      book({ sessionTypeId: solo, centerId: clubSite, startsAt: at(6, "09:30"), student: student("c") }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
  });

  it("replays the same request with the same Idempotency-Key", async () => {
    const s = student();
    const key = `key-${randomUUID()}`;
    const a = await book({ sessionTypeId: solo, centerId: clubSite, startsAt: at(7, "11:00"), student: s }, key);
    const b = await book({ sessionTypeId: solo, centerId: clubSite, startsAt: at(7, "11:00"), student: s }, key);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body.bookingId).toBe(a.body.bookingId);
    const [row] = await t.sql`select count(*)::int as n from bookings b join students s on s.id = b.student_id where s.email = ${s.email}`;
    expect(row?.n).toBe(1);
  });
});

describe("online payment (Stripe Connect, sandbox)", () => {
  it("falls back to on-site payment while the coach has no payment account", async () => {
    const r = await book({ sessionTypeId: solo, centerId: clubPay, startsAt: at(8, "15:00"), student: student() });
    expect(r.body.paymentMode).toBe("on_site");
  });

  it("connects the coach's payment account", async () => {
    const r = await coach.call("POST", "/v1/payments/stripe/onboarding");
    expect(r.status).toBe(200);
    expect(r.body.url).toContain("/payments?stripe=return");
    const s = await coach.call("GET", "/v1/payments/stripe");
    expect(s.body).toMatchObject({ connected: true, chargesEnabled: true, provider: "fake" });
  });

  let paidToken: string;
  it("holds the slot, then confirms it when the payment succeeds", async () => {
    const s = student("pay");
    const r = await book({ sessionTypeId: solo, centerId: clubPay, startsAt: at(9, "16:00"), student: s });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe("pending_payment");
    expect(r.body.checkoutUrl).toMatch(/\/dev\/checkout\/cs_fake_/);
    const co = t.payments.checkouts.get(checkoutId(r.body.checkoutUrl))!;
    expect(co.amountCents).toBe(5000);
    expect(co.connectedAccountId).toMatch(/^acct_fake_/);

    const page = await t.app.request(`/dev/checkout/${checkoutId(r.body.checkoutUrl)}`);
    expect(await page.text()).toContain("MODE TEST");
    const pay = await t.app.request(`/dev/checkout/${checkoutId(r.body.checkoutUrl)}/pay`, { method: "POST" });
    expect(pay.status).toBe(303);
    expect(pay.headers.get("location")).toContain("paid=1");
    // A second "webhook" for the same payment changes nothing.
    await t.app.request(`/dev/checkout/${checkoutId(r.body.checkoutUrl)}/pay`, { method: "POST" });

    const m = await t.pub("GET", `/public/bookings/${encodeURIComponent(r.body.manageToken)}`);
    expect(m.body).toMatchObject({ status: "booked", paymentStatus: "paid", paymentMode: "in_app" });
    expect(t.email.to(s.email).filter((x) => x.subject.startsWith("Paiement reçu"))).toHaveLength(1);
    const [p] = await t.sql`select count(*)::int as n from payments where booking_id = ${r.body.bookingId} and status = 'succeeded'`;
    expect(p?.n).toBe(1);
    paidToken = r.body.manageToken;
  });

  it("refunds a free cancellation and frees the slot", async () => {
    const r = await t.pub("POST", `/public/bookings/${encodeURIComponent(paidToken)}/cancel`);
    expect(r.body).toMatchObject({ late: false, refunded: true, lessonCancelled: true });
    expect(t.payments.refunds.length).toBe(1);
    const slots = await t.pub("GET", `/public/coaches/${slug}/slots?sessionTypeId=${solo}&centerId=${clubPay}&from=${at(9, "00:00")}&to=${at(10, "00:00")}`);
    expect(slots.body.slots.some((x: { startsAt: string }) => x.startsAt === new Date(at(9, "16:00")).toISOString())).toBe(true);
    // Cancelling twice is harmless.
    const again = await t.pub("POST", `/public/bookings/${encodeURIComponent(paidToken)}/cancel`);
    expect(again.body.alreadyCancelled).toBe(true);
  });

  it("releases an unpaid hold after it expires", async () => {
    const r = await book({ sessionTypeId: solo, centerId: clubPay, startsAt: at(9, "18:00"), student: student() });
    await t.sql`update bookings set hold_expires_at = now() - interval '1 hour' where id = ${r.body.bookingId}`;
    const report = await runJobs(t.deps);
    expect(report.holdsExpired).toBe(1);
    const [b] = await t.sql`select status, cancelled_by from bookings where id = ${r.body.bookingId}`;
    expect(b).toMatchObject({ status: "cancelled", cancelledBy: "system" });
    const [p] = await t.sql`select status from payments where booking_id = ${r.body.bookingId}`;
    expect(p?.status).toBe("expired");
    // Paying the old link now refunds instead of booking a released slot.
    const late = await t.app.request(`/dev/checkout/${checkoutId(r.body.checkoutUrl)}/pay`, { method: "POST" });
    expect(late.status).toBe(303);
    const [p2] = await t.sql`select status from payments where booking_id = ${r.body.bookingId}`;
    expect(p2?.status).toBe("refunded");
  });
});

describe("cancellation rules", () => {
  it("marks a cancellation inside the window as late: no refund, still due", async () => {
    await coach.call("PATCH", "/v1/coach", { cancelFreeHours: 168 });
    const s = student();
    const r = await book({ sessionTypeId: solo, centerId: clubSite, startsAt: at(4, "08:00"), student: s });
    const info = await t.pub("GET", `/public/bookings/${encodeURIComponent(r.body.manageToken)}`);
    expect(info.body.cancellation).toMatchObject({ possible: true, free: false, freeHours: 168 });
    const c = await t.pub("POST", `/public/bookings/${encodeURIComponent(r.body.manageToken)}/cancel`);
    expect(c.body).toMatchObject({ late: true, refunded: false });
    const [b] = await t.sql`select payment_status, late_cancel from bookings where id = ${r.body.bookingId}`;
    expect(b).toMatchObject({ paymentStatus: "pending", lateCancel: true });
    await coach.call("PATCH", "/v1/coach", { cancelFreeHours: 24 });
  });

  it("rejects a forged manage link", async () => {
    expect((await t.pub("GET", "/public/bookings/abc.def")).status).toBe(404);
  });

  it("serves an .ics file", async () => {
    const r = await book({ sessionTypeId: solo, centerId: clubSite, startsAt: at(10, "08:00"), student: student() });
    const ics = await t.app.request(`/public/bookings/${encodeURIComponent(r.body.manageToken)}/ics`);
    expect(ics.headers.get("content-type")).toContain("text/calendar");
    expect(await ics.text()).toContain("SUMMARY:Individuel 1h");
  });
});

describe("group lessons", () => {
  let lessonId: string;
  it("creates the lesson with the first student, others join it until full", async () => {
    const start = at(11, "09:00");
    const first = await book({ sessionTypeId: group, centerId: clubSite, startsAt: start, student: student() });
    expect(first.status).toBe(201);
    lessonId = first.body.lessonId;

    const slots = await t.pub("GET", `/public/coaches/${slug}/slots?sessionTypeId=${group}&from=${at(11, "00:00")}&to=${at(12, "00:00")}`);
    expect(slots.body.lessons).toEqual([expect.objectContaining({ lessonId, seatsLeft: 2 })]);

    for (let i = 0; i < 2; i++) {
      const r = await book({ sessionTypeId: group, centerId: clubSite, startsAt: start, lessonId, student: student() });
      expect(r.status).toBe(201);
    }
    const full = await book({ sessionTypeId: group, centerId: clubSite, startsAt: start, lessonId, student: student() });
    expect(full.status).toBe(409);
    expect(full.body.error).toMatch(/complet/);
  });

  it("refuses the same student twice", async () => {
    const s = student();
    const start = at(12, "09:00");
    const a = await book({ sessionTypeId: group, centerId: clubSite, startsAt: start, student: s });
    const b = await book({ sessionTypeId: group, centerId: clubSite, startsAt: start, lessonId: a.body.lessonId, student: s });
    expect(b.status).toBe(409);
  });

  it("cancels a group lesson without enough students at the deadline, confirms a full one", async () => {
    // Move two group lessons inside the 24 h confirmation window.
    const soon = new Date(Date.now() + 20 * 3_600_000);
    const small = await t.sql`select lesson_id from bookings b join lessons l on l.id = b.lesson_id
      where l.session_type_id = ${group} and l.id <> ${lessonId} and b.status = 'booked' limit 1`;
    const smallId = small[0]!.lessonId as string;
    await t.sql`update lessons set starts_at = ${soon.toISOString()}, ends_at = ${new Date(soon.getTime() + 90 * 60_000).toISOString()} where id = ${smallId}`;
    const soon2 = new Date(soon.getTime() + 3 * 3_600_000);
    await t.sql`update lessons set starts_at = ${soon2.toISOString()}, ends_at = ${new Date(soon2.getTime() + 90 * 60_000).toISOString()} where id = ${lessonId}`;

    const report = await runJobs(t.deps);
    expect(report.lessonsCancelled).toBe(1);
    expect(report.lessonsConfirmed).toBe(1);
    const rows = await t.sql`select id, status, cancel_reason from lessons where id in (${smallId}, ${lessonId})`;
    expect(rows.find((r) => r.id === smallId)).toMatchObject({ status: "cancelled", cancelReason: "pas assez d'inscrits" });
    expect(rows.find((r) => r.id === lessonId)?.status).toBe("confirmed");
    expect(t.email.outbox.some((m) => m.subject.startsWith("Cours annulé"))).toBe(true);
    expect(t.email.outbox.filter((m) => m.subject.startsWith("C'est confirmé"))).toHaveLength(3);
    const again = await runJobs(t.deps);
    expect(again.lessonsConfirmed + again.lessonsCancelled).toBe(0);
  });
});

describe("waitlist", () => {
  it("emails waiting students when a slot frees up on their day", async () => {
    const start = at(13, "10:00");
    const holder = await book({ sessionTypeId: solo, centerId: clubSite, startsAt: start, student: student() });
    const w = student("wait");
    const reg = await t.pub("POST", `/public/coaches/${slug}/waitlist`, { sessionTypeId: solo, centerId: null, day: dayOf(start), student: w, consent: true });
    expect(reg.status).toBe(201);
    await t.pub("POST", `/public/bookings/${encodeURIComponent(holder.body.manageToken)}/cancel`);
    const mails = t.email.to(w.email);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toMatch(/place s'est libérée/);
    expect(mails[0]!.text).toContain(`/c/${slug}?type=`);
    const [e] = await t.sql`select status from waitlist_entries where id = ${reg.body.id}`;
    expect(e?.status).toBe("notified");
  });
});

describe("reminders", () => {
  it("sends the 24 h reminder once", async () => {
    const r = await book({ sessionTypeId: solo, centerId: clubSite, startsAt: at(14, "13:00"), student: student("rem") });
    const soon = new Date(Date.now() + 10 * 3_600_000);
    await t.sql`update lessons set starts_at = ${soon.toISOString()}, ends_at = ${new Date(soon.getTime() + 3_600_000).toISOString()} where id = ${r.body.lessonId}`;
    await t.sql`update bookings set created_at = now() - interval '3 days' where id = ${r.body.bookingId}`;
    const first = await runJobs(t.deps);
    expect(first.reminders).toBeGreaterThanOrEqual(1);
    const second = await runJobs(t.deps);
    expect(second.reminders).toBe(0);
  });
});

describe("coach side", () => {
  it("records an on-site payment and lists what is still due", async () => {
    const r = await book({ sessionTypeId: solo, centerId: clubSite, startsAt: at(15, "08:00"), student: student() });
    const past = new Date(Date.now() - 2 * 86_400_000);
    await t.sql`update lessons set starts_at = ${past.toISOString()}, ends_at = ${new Date(past.getTime() + 3_600_000).toISOString()} where id = ${r.body.lessonId}`;
    const upcoming = await book({ sessionTypeId: solo, centerId: clubSite, startsAt: at(15, "10:00"), student: student("later") });
    const tomorrow = new Date(Date.now() + 20 * 3_600_000);
    await t.sql`update lessons set starts_at = ${tomorrow.toISOString()}, ends_at = ${new Date(tomorrow.getTime() + 3_600_000).toISOString()} where id = ${upcoming.body.lessonId}`;
    const due = await coach.call("GET", "/v1/payments/due");
    expect(due.body.some((d: { bookingId: string }) => d.bookingId === r.body.bookingId)).toBe(true);
    // A lesson that has not happened yet is not owed.
    expect(due.body.some((d: { bookingId: string }) => d.bookingId === upcoming.body.bookingId)).toBe(false);

    const att = await coach.call("PATCH", `/v1/bookings/${r.body.bookingId}`, { status: "attended" });
    expect(att.body.status).toBe("attended");
    const paid = await coach.call("POST", `/v1/bookings/${r.body.bookingId}/mark-paid`, { method: "cash" });
    expect(paid.body.paymentStatus).toBe("paid");
    const due2 = await coach.call("GET", "/v1/payments/due");
    expect(due2.body.some((d: { bookingId: string }) => d.bookingId === r.body.bookingId)).toBe(false);

    const detail = await coach.call("GET", `/v1/lessons/${r.body.lessonId}`);
    expect(detail.body.bookings[0]).toMatchObject({ paidWith: "cash", paymentStatus: "paid" });
  });

  it("cancels a lesson: students are refunded and told", async () => {
    const s = student("lc");
    const r = await book({ sessionTypeId: solo, centerId: clubPay, startsAt: at(16, "17:00"), student: s });
    await t.app.request(`/dev/checkout/${checkoutId(r.body.checkoutUrl)}/pay`, { method: "POST" });
    const refundsBefore = t.payments.refunds.length;
    const c = await coach.call("POST", `/v1/lessons/${r.body.lessonId}/cancel`, { reason: "météo" });
    expect(c.body.cancelledBookings).toBe(1);
    expect(t.payments.refunds.length).toBe(refundsBefore + 1);
    const mail = t.email.to(s.email).find((m) => m.subject.startsWith("Cours annulé"));
    expect(mail?.text).toContain("météo");
  });

  it("never shows one coach's bookings to another", async () => {
    const other = await t.createUser({ coach: true });
    const [b] = await t.sql`select id, lesson_id from bookings where coach_id = ${coach.coachId} limit 1`;
    expect((await other.call("GET", `/v1/lessons/${b!.lessonId}`)).status).toBe(404);
    expect((await other.call("POST", `/v1/bookings/${b!.id}/mark-paid`, { method: "cash" })).status).toBe(404);
    expect((await other.call("POST", `/v1/bookings/${b!.id}/cancel`)).status).toBe(404);
    expect((await other.call("GET", "/v1/payments/due")).body).toEqual([]);
  });
});

describe("student space", () => {
  it("shows a student their own bookings, linked by confirmed email", async () => {
    const s = student("space");
    await book({ sessionTypeId: solo, centerId: clubSite, startsAt: at(17, "09:00"), student: s });
    await book({ sessionTypeId: solo, centerId: clubSite, startsAt: at(17, "11:00"), student: student("someone-else") });
    const uid = randomUUID();
    await t.sql`insert into auth.users (id, email, email_confirmed_at) values (${uid}, ${s.email}, now())`;
    const res = await t.app.request("/v1/student/bookings", { headers: { "x-dev-user-id": uid } });
    const list = (await res.json()) as { lesson: { sessionName: string }; manageToken: string }[];
    expect(res.status).toBe(200);
    expect(list).toHaveLength(1);
    expect(list[0]!.lesson.sessionName).toBe("Individuel 1h");
    expect(list[0]!.manageToken).toBeTruthy();
  });
});
