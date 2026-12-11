import { DateTime } from "luxon";
import { type Interval, merge, subtract } from "./interval.js";
import type { AvailabilityException, AvailabilityRule, AvailabilityWindow, CenterRef } from "./types.js";

export interface ExpandInput {
  rules: readonly AvailabilityRule[];
  exceptions: readonly AvailabilityException[];
  centers: readonly CenterRef[];
  from: string;
  to: string;
  /** If set, only keep rules open to this session type. */
  sessionTypeId?: string;
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function parseLocalTime(hhmm: string): { hour: number; minute: number } {
  const m = TIME_RE.exec(hhmm);
  if (!m) throw new Error(`Invalid time "${hhmm}", expected HH:mm`);
  return { hour: Number(m[1]), minute: Number(m[2]) };
}

/**
 * Expands recurring rules and exceptions into concrete windows, per center, within [from, to).
 * Local times are resolved in each center's time zone, so DST changes keep "18:00" at 18:00.
 */
export function expandAvailability(input: ExpandInput): Map<string, Interval[]> {
  const range: Interval = { start: Date.parse(input.from), end: Date.parse(input.to) };
  const tzByCenter = new Map(input.centers.map((c) => [c.id, c.timezone]));
  const byCenter = new Map<string, Interval[]>();
  const push = (centerId: string, i: Interval) => {
    const list = byCenter.get(centerId) ?? [];
    list.push(i);
    byCenter.set(centerId, list);
  };

  for (const rule of input.rules) {
    if (input.sessionTypeId && rule.sessionTypeIds && !rule.sessionTypeIds.includes(input.sessionTypeId)) continue;
    const zone = tzByCenter.get(rule.centerId);
    if (!zone) continue;
    const start = parseLocalTime(rule.startTime);
    const end = parseLocalTime(rule.endTime);
    const interval = Math.max(1, Math.floor(rule.intervalWeeks));
    const anchorWeek = DateTime.fromISO(rule.validFrom, { zone }).startOf("week");
    const firstDay = DateTime.fromMillis(range.start, { zone }).startOf("day").minus({ days: 1 });
    const lastDay = DateTime.fromMillis(range.end, { zone }).startOf("day");
    const validFrom = DateTime.fromISO(rule.validFrom, { zone }).startOf("day");
    const validUntil = rule.validUntil ? DateTime.fromISO(rule.validUntil, { zone }).startOf("day") : null;

    for (let day = firstDay; day <= lastDay; day = day.plus({ days: 1 })) {
      if (day < validFrom) continue;
      if (validUntil && day > validUntil) break;
      if (!rule.weekdays.includes(day.weekday as AvailabilityRule["weekdays"][number])) continue;
      const weeksSinceAnchor = Math.round(day.startOf("week").diff(anchorWeek, "weeks").weeks);
      if (weeksSinceAnchor % interval !== 0) continue;
      const s = day.set({ hour: start.hour, minute: start.minute });
      const e = day.set({ hour: end.hour, minute: end.minute });
      const i = { start: s.toMillis(), end: e.toMillis() };
      const clipped = { start: Math.max(i.start, range.start), end: Math.min(i.end, range.end) };
      if (clipped.start < clipped.end) push(rule.centerId, clipped);
    }
  }

  for (const ex of input.exceptions) {
    if (ex.kind !== "extra" || !ex.centerId || !tzByCenter.has(ex.centerId)) continue;
    const i = { start: Math.max(Date.parse(ex.startsAt), range.start), end: Math.min(Date.parse(ex.endsAt), range.end) };
    if (i.start < i.end) push(ex.centerId, i);
  }

  const closedEverywhere = input.exceptions
    .filter((e) => e.kind === "closed" && e.centerId === null)
    .map((e) => ({ start: Date.parse(e.startsAt), end: Date.parse(e.endsAt) }));

  for (const [centerId, list] of byCenter) {
    const closedHere = input.exceptions
      .filter((e) => e.kind === "closed" && e.centerId === centerId)
      .map((e) => ({ start: Date.parse(e.startsAt), end: Date.parse(e.endsAt) }));
    byCenter.set(centerId, subtract(merge(list), [...closedEverywhere, ...closedHere]));
  }
  return byCenter;
}

export function toWindows(map: Map<string, Interval[]>): AvailabilityWindow[] {
  const out: AvailabilityWindow[] = [];
  for (const [centerId, list] of map) {
    for (const i of list) {
      out.push({ centerId, startsAt: new Date(i.start).toISOString(), endsAt: new Date(i.end).toISOString() });
    }
  }
  return out.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}
