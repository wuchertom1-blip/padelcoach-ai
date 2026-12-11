import { expandAvailability, fillRate, toWindows } from "@padelcoach/core";
import { Hono } from "hono";
import { DateTime } from "luxon";
import { type AppEnv, type Deps, userDb } from "../context.js";
import { type Tx, iso } from "../db.js";
import { loadScheduling } from "../scheduling.js";

const INACTIVE_DAYS = 30;

async function revenue(tx: Tx, coachId: string, from: string, to: string, now: string) {
  // Collected: money received in the period (online net of platform fee, or recorded on site).
  const collected = await tx`
    select l.center_id, coalesce(sum(p.amount_cents - p.platform_fee_cents), 0)::int as cents
    from payments p left join bookings b on b.id = p.booking_id left join lessons l on l.id = b.lesson_id
    where p.coach_id = ${coachId} and p.status = 'succeeded' and p.paid_at >= ${from} and p.paid_at < ${to}
    group by l.center_id`;
  // Due: lessons of the period that took place (or late cancellations) and are not paid yet.
  const due = await tx`
    select l.center_id, coalesce(sum(b.price_cents), 0)::int as cents
    from bookings b join lessons l on l.id = b.lesson_id
    where b.coach_id = ${coachId} and b.payment_status = 'pending' and l.status <> 'cancelled'
      and l.starts_at >= ${from} and l.starts_at < ${to} and l.starts_at <= ${now}
      and (b.status in ('booked', 'attended', 'no_show') or (b.status = 'cancelled' and b.late_cancel))
    group by l.center_id`;
  // Upcoming: booked lessons still to come in the period, not paid in advance.
  const upcoming = await tx`
    select l.center_id, coalesce(sum(b.price_cents), 0)::int as cents
    from bookings b join lessons l on l.id = b.lesson_id
    where b.coach_id = ${coachId} and b.payment_status = 'pending' and l.status <> 'cancelled'
      and b.status in ('booked', 'pending_payment') and l.starts_at > ${now} and l.starts_at >= ${from} and l.starts_at < ${to}
    group by l.center_id`;
  const byCenter = new Map<string | null, { collectedCents: number; dueCents: number; upcomingCents: number }>();
  const add = (rows: readonly Record<string, unknown>[], key: "collectedCents" | "dueCents" | "upcomingCents") => {
    for (const r of rows) {
      const id = (r.centerId as string | null) ?? null;
      const e = byCenter.get(id) ?? { collectedCents: 0, dueCents: 0, upcomingCents: 0 };
      e[key] += r.cents as number;
      byCenter.set(id, e);
    }
  };
  add(collected, "collectedCents");
  add(due, "dueCents");
  add(upcoming, "upcomingCents");
  const centers = [...byCenter.entries()].map(([centerId, v]) => ({ centerId, ...v }));
  const sum = (k: "collectedCents" | "dueCents" | "upcomingCents") => centers.reduce((s, x) => s + x[k], 0);
  return { from, to, collectedCents: sum("collectedCents"), dueCents: sum("dueCents"), upcomingCents: sum("upcomingCents"), centers };
}

/** Coach home: money, fill rate, active students, who to call back, today's lessons, courts to book. */
export function dashboardRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  r.get("/dashboard", async (c) => {
    const coachId = c.get("coachId");
    const out = await userDb(deps, c, async (tx) => {
      const [coach] = await tx`select timezone from coaches where id = ${coachId}`;
      const zone = coach!.timezone as string;
      const nowDt = DateTime.now().setZone(zone);
      const now = nowDt.toUTC().toISO()!;
      const week = { from: nowDt.startOf("week").toUTC().toISO()!, to: nowDt.startOf("week").plus({ weeks: 1 }).toUTC().toISO()! };
      const month = { from: nowDt.startOf("month").toUTC().toISO()!, to: nowDt.startOf("month").plus({ months: 1 }).toUTC().toISO()! };
      const today = { from: nowDt.startOf("day").toUTC().toISO()!, to: nowDt.startOf("day").plus({ days: 1 }).toUTC().toISO()! };

      const centers = await tx`select id, name, color from centers where coach_id = ${coachId} order by name`;
      const weekRevenue = await revenue(tx, coachId, week.from, week.to, now);
      const monthRevenue = await revenue(tx, coachId, month.from, month.to, now);

      const sched = await loadScheduling(tx, coachId, week.from, week.to);
      const windows = toWindows(expandAvailability({ rules: sched.rules, exceptions: sched.exceptions, centers: sched.centers, from: week.from, to: week.to }));
      const fill = fillRate(windows, sched.lessons.filter((l) => l.startsAt < week.to && l.endsAt > week.from));

      const [active] = await tx`
        select count(distinct b.student_id)::int as n
        from bookings b join lessons l on l.id = b.lesson_id
        where b.coach_id = ${coachId} and b.status in ('booked', 'attended', 'pending_payment')
          and l.starts_at > ${now}::timestamptz - make_interval(days => ${INACTIVE_DAYS})`;

      const inactive = await tx`
        select s.id, s.first_name, s.last_name, s.phone, cs.whatsapp_consent_at, max(l.starts_at) as last_lesson_at
        from coach_students cs join students s on s.id = cs.student_id
        join bookings b on b.student_id = s.id and b.coach_id = cs.coach_id and b.status in ('booked', 'attended')
        join lessons l on l.id = b.lesson_id
        where cs.coach_id = ${coachId} and cs.archived_at is null
        group by s.id, cs.whatsapp_consent_at
        having max(l.starts_at) < ${now}::timestamptz - make_interval(days => ${INACTIVE_DAYS})
        order by max(l.starts_at) desc limit 20`;

      const todayLessons = await tx`
        select l.id, l.starts_at, l.ends_at, l.status, l.court_status, ce.name as center_name, ce.color as center_color,
               st.name as session_name,
               coalesce(json_agg(json_build_object('firstName', s.first_name, 'lastName', s.last_name, 'paymentStatus', b.payment_status))
                        filter (where b.id is not null and b.status <> 'cancelled'), '[]') as students
        from lessons l join centers ce on ce.id = l.center_id join session_types st on st.id = l.session_type_id
        left join bookings b on b.lesson_id = l.id left join students s on s.id = b.student_id
        where l.coach_id = ${coachId} and l.status <> 'cancelled' and l.starts_at >= ${today.from} and l.starts_at < ${today.to}
        group by l.id, ce.name, ce.color, st.name order by l.starts_at`;

      const courts = await tx`
        select l.id, l.starts_at, ce.name as center_name from lessons l join centers ce on ce.id = l.center_id
        where l.coach_id = ${coachId} and l.status in ('scheduled', 'confirmed') and l.court_status = 'to_book'
          and l.starts_at > ${now} and l.starts_at < ${now}::timestamptz + interval '14 days'
          and exists (select 1 from bookings b where b.lesson_id = l.id and b.status = 'booked')
        order by l.starts_at limit 20`;

      return {
        timezone: zone,
        centers,
        week: weekRevenue,
        month: monthRevenue,
        fillRate: { ...fill, from: week.from, to: week.to },
        activeStudents: active!.n as number,
        inactiveStudents: inactive.map((s) => {
          const days = Math.floor((Date.parse(now) - (s.lastLessonAt as Date).getTime()) / 86_400_000);
          return {
            id: s.id,
            firstName: s.firstName,
            lastName: s.lastName,
            phone: s.phone,
            whatsappConsent: Boolean(s.whatsappConsentAt),
            lastLessonAt: iso(s.lastLessonAt),
            daysSince: days,
            suggestion: `Salut ${s.firstName as string} ! Ça fait ${Math.round(days / 7)} semaines qu'on ne s'est pas vus sur le terrain. Je t'ai gardé quelques créneaux cette semaine, ça te dit de reprendre ?`,
          };
        }),
        today: todayLessons,
        courtsToBook: courts,
      };
    });
    return c.json(out);
  });

  return r;
}
