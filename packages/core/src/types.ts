/** ISO weekday: 1 = Monday … 7 = Sunday. */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface CenterRef {
  id: string;
  /** IANA time zone, e.g. "Europe/Paris". */
  timezone: string;
}

/** Recurring availability ("every Tuesday 18:00–21:00 at Club A"). Times are local to the center. */
export interface AvailabilityRule {
  id: string;
  centerId: string;
  weekdays: IsoWeekday[];
  /** Local "HH:mm". */
  startTime: string;
  /** Local "HH:mm", after startTime (same day). */
  endTime: string;
  /** First day the rule applies, local "YYYY-MM-DD". */
  validFrom: string;
  /** Last day the rule applies (inclusive), or null for no end. */
  validUntil: string | null;
  /** 1 = every week, 2 = every other week… counted from validFrom's week. */
  intervalWeeks: number;
  /** Session types bookable in this window; null means all. */
  sessionTypeIds: string[] | null;
}

/**
 * One-off change to availability.
 * - closed: removes availability (holidays, tournament). centerId null = every center.
 * - extra: adds availability at a center outside the usual rules.
 */
export interface AvailabilityException {
  id: string;
  kind: "closed" | "extra";
  centerId: string | null;
  startsAt: string;
  endsAt: string;
}

export interface BusyInterval {
  startsAt: string;
  endsAt: string;
}

export interface LessonRef extends BusyInterval {
  id: string;
  centerId: string;
  status: "scheduled" | "confirmed" | "completed" | "cancelled";
}

export interface CourtBlock extends BusyInterval {
  centerId: string;
}

export interface TravelTime {
  centerAId: string;
  centerBId: string;
  minutes: number;
}

export interface SessionTypeRef {
  id: string;
  durationMinutes: number;
  /** Centers where this session is offered; empty = all. */
  centerIds: string[];
}

export interface AvailabilityWindow {
  centerId: string;
  startsAt: string;
  endsAt: string;
}

export interface FreeSlot {
  centerId: string;
  sessionTypeId: string;
  startsAt: string;
  endsAt: string;
}
