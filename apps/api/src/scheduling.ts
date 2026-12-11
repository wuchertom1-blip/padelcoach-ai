import type {
  AvailabilityException,
  AvailabilityRule,
  CenterRef,
  IsoWeekday,
  LessonRef,
  SessionTypeRef,
  TravelTime,
} from "@padelcoach/core";
import { type Tx, iso } from "./db.js";
import { RULE_SELECT } from "./routes/availability.js";

export interface SchedulingData {
  coach: { id: string; timezone: string; defaultTravelMinutes: number; minNoticeMinutes: number };
  centers: (CenterRef & { name: string; color: string; paymentRule: string })[];
  rules: AvailabilityRule[];
  exceptions: AvailabilityException[];
  lessons: (LessonRef & { sessionTypeId: string; courtStatus: string; bookedCount: number })[];
  externalEvents: { id: string; title: string; startsAt: string; endsAt: string }[];
  travelTimes: TravelTime[];
  sessionTypes: (SessionTypeRef & { name: string; color: string | null; minStudents: number; maxStudents: number })[];
}

/**
 * Loads everything the slot engine needs for one coach and one range.
 * Lessons and events are loaded with a margin so travel buffers at the edges are correct.
 */
export async function loadScheduling(tx: Tx, coachId: string, from: string, to: string): Promise<SchedulingData> {
  const [coach] = await tx`
    select id, timezone, default_travel_minutes, min_notice_minutes from coaches where id = ${coachId}`;
  const centers = await tx`
    select id, name, color, timezone, payment_rule from centers where coach_id = ${coachId} and archived_at is null`;
  const rules = await tx`select ${tx.unsafe(RULE_SELECT)} from availability_rules where coach_id = ${coachId}`;
  const exceptions = await tx`
    select id, kind, center_id, starts_at, ends_at from availability_exceptions
    where coach_id = ${coachId} and ends_at > ${from} and starts_at < ${to}`;
  const lessons = await tx`
    select l.id, l.center_id, l.session_type_id, l.starts_at, l.ends_at, l.status, l.court_status,
           (select count(*)::int from bookings b where b.lesson_id = l.id and b.status <> 'cancelled') as booked_count
    from lessons l
    where l.coach_id = ${coachId} and l.status <> 'cancelled'
      and l.ends_at > ${from}::timestamptz - interval '4 hours' and l.starts_at < ${to}::timestamptz + interval '4 hours'
    order by l.starts_at`;
  const events = await tx`
    select id, title, starts_at, ends_at from external_events
    where coach_id = ${coachId} and ends_at > ${from} and starts_at < ${to} order by starts_at`;
  const travel = await tx`select center_a_id, center_b_id, minutes from center_travel_times where coach_id = ${coachId}`;
  const sessionTypes = await tx`
    select st.id, st.name, st.color, st.duration_minutes, st.min_students, st.max_students,
           coalesce(array_agg(sp.center_id) filter (where sp.center_id is not null), '{}') as center_ids
    from session_types st left join session_prices sp on sp.session_type_id = st.id
    where st.coach_id = ${coachId} and st.archived_at is null group by st.id`;

  return {
    coach: {
      id: coach!.id as string,
      timezone: coach!.timezone as string,
      defaultTravelMinutes: coach!.defaultTravelMinutes as number,
      minNoticeMinutes: coach!.minNoticeMinutes as number,
    },
    centers: centers.map((c) => ({
      id: c.id as string,
      name: c.name as string,
      color: c.color as string,
      timezone: c.timezone as string,
      paymentRule: c.paymentRule as string,
    })),
    rules: rules.map((r) => ({
      id: r.id as string,
      centerId: r.centerId as string,
      weekdays: (r.weekdays as number[]).map(Number) as IsoWeekday[],
      startTime: r.startTime as string,
      endTime: r.endTime as string,
      validFrom: r.validFrom as string,
      validUntil: (r.validUntil as string | null) ?? null,
      intervalWeeks: r.intervalWeeks as number,
      sessionTypeIds: (r.sessionTypeIds as string[] | null) ?? null,
    })),
    exceptions: exceptions.map((e) => ({
      id: e.id as string,
      kind: e.kind as "closed" | "extra",
      centerId: (e.centerId as string | null) ?? null,
      startsAt: iso(e.startsAt),
      endsAt: iso(e.endsAt),
    })),
    lessons: lessons.map((l) => ({
      id: l.id as string,
      centerId: l.centerId as string,
      sessionTypeId: l.sessionTypeId as string,
      startsAt: iso(l.startsAt),
      endsAt: iso(l.endsAt),
      status: l.status as LessonRef["status"],
      courtStatus: l.courtStatus as string,
      bookedCount: l.bookedCount as number,
    })),
    externalEvents: events.map((e) => ({ id: e.id as string, title: e.title as string, startsAt: iso(e.startsAt), endsAt: iso(e.endsAt) })),
    travelTimes: travel.map((t) => ({ centerAId: t.centerAId as string, centerBId: t.centerBId as string, minutes: t.minutes as number })),
    sessionTypes: sessionTypes.map((s) => ({
      id: s.id as string,
      name: s.name as string,
      color: (s.color as string | null) ?? null,
      durationMinutes: s.durationMinutes as number,
      minStudents: s.minStudents as number,
      maxStudents: s.maxStudents as number,
      centerIds: s.centerIds as string[],
    })),
  };
}
