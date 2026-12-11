import { DateTime } from "luxon";

export const DEFAULT_ZONE = "Europe/Paris";

export type View = "day" | "week" | "month";

/** Range [start, end) shown by the agenda for a given anchor day. */
export function rangeFor(view: View, anchor: DateTime): { start: DateTime; end: DateTime; days: DateTime[] } {
  const start =
    view === "day" ? anchor.startOf("day") : view === "week" ? anchor.startOf("week") : anchor.startOf("month").startOf("week");
  const end =
    view === "day" ? start.plus({ days: 1 }) : view === "week" ? start.plus({ weeks: 1 }) : anchor.endOf("month").endOf("week").plus({ milliseconds: 1 });
  const days: DateTime[] = [];
  for (let d = start; d < end; d = d.plus({ days: 1 })) days.push(d);
  return { start, end, days };
}

export function shift(view: View, anchor: DateTime, dir: 1 | -1): DateTime {
  return view === "day" ? anchor.plus({ days: dir }) : view === "week" ? anchor.plus({ weeks: dir }) : anchor.plus({ months: dir });
}

export function title(view: View, anchor: DateTime): string {
  if (view === "day") return anchor.setLocale("fr").toFormat("cccc d LLLL");
  if (view === "month") return anchor.setLocale("fr").toFormat("LLLL yyyy");
  const { start, end } = rangeFor("week", anchor);
  const last = end.minus({ days: 1 });
  return start.month === last.month
    ? `${start.toFormat("d")} – ${last.setLocale("fr").toFormat("d LLL yyyy")}`
    : `${start.setLocale("fr").toFormat("d LLL")} – ${last.setLocale("fr").toFormat("d LLL yyyy")}`;
}

export function hhmm(iso: string, zone = DEFAULT_ZONE): string {
  return DateTime.fromISO(iso, { zone }).toFormat("HH:mm");
}

export function minutesOfDay(iso: string, zone = DEFAULT_ZONE): number {
  const d = DateTime.fromISO(iso, { zone });
  return d.hour * 60 + d.minute;
}

export function toHHMM(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
