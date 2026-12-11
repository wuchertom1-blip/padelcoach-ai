/**
 * Half-open time interval [start, end) in epoch milliseconds (UTC).
 */
export interface Interval {
  start: number;
  end: number;
}

export const MINUTE = 60_000;

export function isEmpty(i: Interval): boolean {
  return i.end <= i.start;
}

export function overlaps(a: Interval, b: Interval): boolean {
  return a.start < b.end && b.start < a.end;
}

export function contains(outer: Interval, inner: Interval): boolean {
  return outer.start <= inner.start && inner.end <= outer.end;
}

/** Sorts and merges overlapping or touching intervals. */
export function merge(intervals: readonly Interval[]): Interval[] {
  const sorted = intervals.filter((i) => !isEmpty(i)).sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const i of sorted) {
    const last = out.at(-1);
    if (last && i.start <= last.end) {
      last.end = Math.max(last.end, i.end);
    } else {
      out.push({ start: i.start, end: i.end });
    }
  }
  return out;
}

/** Removes every `blocked` interval from `base`. Result is merged and sorted. */
export function subtract(base: readonly Interval[], blocked: readonly Interval[]): Interval[] {
  const blocks = merge(blocked);
  const out: Interval[] = [];
  for (const b of merge(base)) {
    let cursor = b.start;
    for (const x of blocks) {
      if (x.end <= cursor) continue;
      if (x.start >= b.end) break;
      if (x.start > cursor) out.push({ start: cursor, end: Math.min(x.start, b.end) });
      cursor = Math.max(cursor, x.end);
      if (cursor >= b.end) break;
    }
    if (cursor < b.end) out.push({ start: cursor, end: b.end });
  }
  return out;
}

export function intersect(a: readonly Interval[], b: readonly Interval[]): Interval[] {
  const out: Interval[] = [];
  const ma = merge(a);
  const mb = merge(b);
  let i = 0;
  let j = 0;
  while (i < ma.length && j < mb.length) {
    const x = ma[i]!;
    const y = mb[j]!;
    const start = Math.max(x.start, y.start);
    const end = Math.min(x.end, y.end);
    if (start < end) out.push({ start, end });
    if (x.end < y.end) i++;
    else j++;
  }
  return out;
}

export function fromIso(startIso: string, endIso: string): Interval {
  return { start: Date.parse(startIso), end: Date.parse(endIso) };
}
