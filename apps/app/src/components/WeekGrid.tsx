import type { AgendaDto } from "@padelcoach/api-client";
import { DateTime } from "luxon";
import { useEffect, useMemo, useRef, useState } from "react";
import { type GestureResponderEvent, Platform, Pressable, ScrollView, type ScrollViewInstance, Text, View } from "react-native";
import { minutesOfDay, toHHMM } from "../lib/dates";
import { font, radius, space, useColors, withAlpha } from "../lib/theme";

const HOUR_HEIGHT = 52;
const SNAP = 15;
const GUTTER = 44;
const LONG_PRESS_MS = 250;

export interface GridProps {
  days: DateTime[];
  zone: string;
  agenda: AgendaDto;
  centerFilter: string | null;
  startHour?: number;
  endHour?: number;
  onCreateRange: (day: DateTime, startMin: number, endMin: number) => void;
  onPressLesson: (id: string) => void;
}

interface Block {
  key: string;
  top: number;
  height: number;
  kind: "window" | "lesson" | "personal";
  color: string;
  label: string;
  sub?: string;
  id?: string;
}

/**
 * Day / week agenda. Availability windows are tinted with the center color, lessons are solid,
 * personal calendar events are grey. Drag on the grid (press and hold on touch screens) to create availability.
 */
export function WeekGrid({ days, zone, agenda, centerFilter, startHour = 7, endHour = 23, onCreateRange, onPressLesson }: GridProps) {
  const c = useColors();
  const total = (endHour - startHour) * 60;
  const height = (endHour - startHour) * HOUR_HEIGHT;
  const today = DateTime.now().setZone(zone).startOf("day");
  const centerColor = useMemo(() => new Map(agenda.centers.map((x) => [x.id, x.color])), [agenda.centers]);
  const centerName = useMemo(() => new Map(agenda.centers.map((x) => [x.id, x.name])), [agenda.centers]);
  const sessionName = useMemo(() => new Map(agenda.sessionTypes.map((x) => [x.id, x.name])), [agenda.sessionTypes]);

  const y = (min: number) => ((min - startHour * 60) / 60) * HOUR_HEIGHT;
  const blocksFor = (day: DateTime): Block[] => {
    const dayKey = day.toISODate();
    const inDay = (iso: string) => DateTime.fromISO(iso, { zone }).toISODate() === dayKey;
    const clamp = (s: number, e: number) => {
      const top = y(Math.max(s, startHour * 60));
      return { top, height: Math.max(14, y(Math.min(e, endHour * 60)) - top) };
    };
    const out: Block[] = [];
    for (const w of agenda.windows) {
      if (!inDay(w.startsAt) || (centerFilter && w.centerId !== centerFilter)) continue;
      out.push({
        key: `w-${w.centerId}-${w.startsAt}`,
        ...clamp(minutesOfDay(w.startsAt, zone), minutesOfDay(w.endsAt, zone) || 24 * 60),
        kind: "window",
        color: centerColor.get(w.centerId) ?? c.primary,
        label: centerName.get(w.centerId) ?? "",
      });
    }
    for (const e of agenda.externalEvents) {
      if (!inDay(e.startsAt)) continue;
      out.push({ key: `e-${e.id}`, ...clamp(minutesOfDay(e.startsAt, zone), minutesOfDay(e.endsAt, zone) || 24 * 60), kind: "personal", color: c.personal, label: e.title || "Occupé" });
    }
    for (const l of agenda.lessons) {
      if (!inDay(l.startsAt) || (centerFilter && l.centerId !== centerFilter)) continue;
      out.push({
        key: `l-${l.id}`,
        id: l.id,
        ...clamp(minutesOfDay(l.startsAt, zone), minutesOfDay(l.endsAt, zone) || 24 * 60),
        kind: "lesson",
        color: centerColor.get(l.centerId) ?? c.primary,
        label: sessionName.get(l.sessionTypeId) ?? "Cours",
        sub: `${minutesToLabel(minutesOfDay(l.startsAt, zone))} · ${l.bookedCount} él.`,
      });
    }
    return out;
  };

  // Open the grid on the first event of the visible days (lessons are mostly in the evening).
  const scrollRef = useRef<ScrollViewInstance>(null);
  const firstKey = days[0]?.toISODate();
  useEffect(() => {
    const visible = new Set(days.map((d) => d.toISODate()));
    const starts = [...agenda.windows, ...agenda.lessons]
      .filter((x) => visible.has(DateTime.fromISO(x.startsAt, { zone }).toISODate()))
      .map((x) => minutesOfDay(x.startsAt, zone));
    const first = starts.length ? Math.min(...starts) : 9 * 60;
    const t = setTimeout(() => scrollRef.current?.scrollTo({ y: Math.max(0, y(first) - HOUR_HEIGHT / 2), animated: false }), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstKey, days.length, agenda]);

  // --- drag to create -------------------------------------------------------
  const [draft, setDraft] = useState<{ day: number; a: number; b: number } | null>(null);
  const drag = useRef<{ day: number; startMin: number; end?: number; pageY: number; active: boolean; moved: boolean; timer?: ReturnType<typeof setTimeout> } | null>(null);
  const snap = (min: number) => Math.max(startHour * 60, Math.min(endHour * 60, Math.round(min / SNAP) * SNAP));
  const minAt = (locationY: number) => startHour * 60 + (locationY / HOUR_HEIGHT) * 60;

  const handlers = (dayIndex: number) => ({
    onStartShouldSetResponder: () => true,
    onResponderGrant: (e: GestureResponderEvent) => {
      const startMin = snap(minAt(e.nativeEvent.locationY) - SNAP / 2);
      const state = { day: dayIndex, startMin, pageY: e.nativeEvent.pageY, active: Platform.OS === "web", moved: false } as NonNullable<typeof drag.current>;
      drag.current = state;
      if (!state.active) {
        state.timer = setTimeout(() => {
          state.active = true;
          setDraft({ day: dayIndex, a: startMin, b: startMin + 60 });
        }, LONG_PRESS_MS);
      }
    },
    onResponderMove: (e: GestureResponderEvent) => {
      const d = drag.current;
      if (!d) return;
      const delta = e.nativeEvent.pageY - d.pageY;
      if (Math.abs(delta) > 6) d.moved = true;
      if (!d.active) return;
      const end = snap(d.startMin + (delta / HOUR_HEIGHT) * 60);
      d.end = end;
      setDraft({ day: d.day, a: Math.min(d.startMin, end), b: Math.max(d.startMin, end) });
    },
    // While dragging, keep the gesture; before that, let the ScrollView scroll.
    onResponderTerminationRequest: () => !drag.current?.active,
    onResponderTerminate: () => {
      if (drag.current?.timer) clearTimeout(drag.current.timer);
      drag.current = null;
      setDraft(null);
    },
    onResponderRelease: () => {
      const d = drag.current;
      if (d?.timer) clearTimeout(d.timer);
      drag.current = null;
      setDraft(null);
      if (!d) return;
      const day = days[d.day];
      if (!day) return;
      if (!d.moved || !d.active) {
        // Simple tap: propose one hour from the tapped quarter.
        if (!d.moved) onCreateRange(day, d.startMin, Math.min(endHour * 60, d.startMin + 60));
        return;
      }
      const end = d.end ?? d.startMin + 60;
      const a = Math.min(d.startMin, end);
      const b = Math.max(d.startMin, end);
      if (b - a >= 30) onCreateRange(day, a, b);
    },
  });

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row", paddingLeft: GUTTER, borderBottomWidth: 1, borderColor: c.border }}>
        {days.map((d) => {
          const isToday = d.hasSame(today, "day");
          return (
            <View key={d.toISODate()} style={{ flex: 1, alignItems: "center", paddingVertical: space.sm }}>
              <Text style={{ color: c.textMuted, fontSize: 12, textTransform: "capitalize" }}>{d.setLocale("fr").toFormat("ccc")}</Text>
              <View style={{ minWidth: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: isToday ? c.primary : "transparent" }}>
                <Text style={{ color: isToday ? c.primaryText : c.text, fontWeight: "700", fontSize: font.md }}>{d.day}</Text>
              </View>
            </View>
          );
        })}
      </View>
      <ScrollView ref={scrollRef} contentContainerStyle={{ paddingBottom: 96 }}>
        <View style={{ flexDirection: "row", height }}>
          <View style={{ width: GUTTER }}>
            {Array.from({ length: endHour - startHour }, (_, i) => (
              <Text key={i} style={{ position: "absolute", top: i * HOUR_HEIGHT - 7, right: 6, color: c.textMuted, fontSize: 11 }}>
                {i === 0 ? "" : `${startHour + i}h`}
              </Text>
            ))}
          </View>
          {days.map((day, i) => (
            <View
              key={day.toISODate()}
              testID={`day-column-${day.toISODate()}`}
              style={{ flex: 1, borderLeftWidth: 1, borderColor: c.gridLine, height }}
              {...handlers(i)}
            >
              {Array.from({ length: endHour - startHour }, (_, h) => (
                <View key={h} pointerEvents="none" style={{ position: "absolute", top: h * HOUR_HEIGHT, left: 0, right: 0, borderTopWidth: 1, borderColor: c.gridLine }} />
              ))}
              {blocksFor(day).map((b) =>
                b.kind === "lesson" ? (
                  <Pressable
                    key={b.key}
                    testID={`lesson-${b.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={`${b.label} ${b.sub ?? ""}`}
                    onPress={() => b.id && onPressLesson(b.id)}
                    style={{ position: "absolute", top: b.top + 1, height: b.height - 2, left: 3, right: 3, borderRadius: radius.sm, backgroundColor: b.color, padding: 3, overflow: "hidden" }}
                  >
                    <Text numberOfLines={1} style={{ color: "#05130a", fontSize: 11, fontWeight: "700" }}>{b.label}</Text>
                    {b.height > 30 ? <Text numberOfLines={1} style={{ color: "#05130a", fontSize: 10 }}>{b.sub}</Text> : null}
                  </Pressable>
                ) : (
                  <View
                    key={b.key}
                    pointerEvents="none"
                    testID={b.kind === "window" ? "availability-window" : "personal-event"}
                    style={{
                      position: "absolute",
                      top: b.top,
                      height: b.height,
                      left: b.kind === "personal" ? "45%" : 0,
                      right: 0,
                      backgroundColor: withAlpha(b.color, b.kind === "personal" ? 0.35 : 0.16),
                      borderLeftWidth: 3,
                      borderColor: b.color,
                      padding: 2,
                    }}
                  >
                    <Text numberOfLines={1} style={{ color: c.textMuted, fontSize: 10 }}>{b.label}</Text>
                  </View>
                ),
              )}
              {draft?.day === i ? (
                <View
                  pointerEvents="none"
                  testID="drag-draft"
                  style={{ position: "absolute", top: y(draft.a), height: Math.max(8, y(draft.b) - y(draft.a)), left: 2, right: 2, borderRadius: radius.sm, borderWidth: 2, borderStyle: "dashed", borderColor: c.primary, backgroundColor: withAlpha(c.primary, 0.2) }}
                >
                  <Text style={{ color: c.text, fontSize: 11, fontWeight: "700", padding: 2 }}>
                    {toHHMM(draft.a)} – {toHHMM(draft.b)}
                  </Text>
                </View>
              ) : null}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

function minutesToLabel(m: number) {
  return toHHMM(m);
}

/** Month overview: lessons and free hours per day. Tap a day to open it. */
export function MonthGrid({ days, anchor, zone, agenda, centerFilter, onPressDay }: { days: DateTime[]; anchor: DateTime; zone: string; agenda: AgendaDto; centerFilter: string | null; onPressDay: (d: DateTime) => void }) {
  const c = useColors();
  const stats = useMemo(() => {
    const m = new Map<string, { lessons: number; freeMin: number }>();
    const key = (iso: string) => DateTime.fromISO(iso, { zone }).toISODate()!;
    for (const w of agenda.windows) {
      if (centerFilter && w.centerId !== centerFilter) continue;
      const s = m.get(key(w.startsAt)) ?? { lessons: 0, freeMin: 0 };
      s.freeMin += (Date.parse(w.endsAt) - Date.parse(w.startsAt)) / 60000;
      m.set(key(w.startsAt), s);
    }
    for (const l of agenda.lessons) {
      if (centerFilter && l.centerId !== centerFilter) continue;
      const s = m.get(key(l.startsAt)) ?? { lessons: 0, freeMin: 0 };
      s.lessons += 1;
      s.freeMin -= (Date.parse(l.endsAt) - Date.parse(l.startsAt)) / 60000;
      m.set(key(l.startsAt), s);
    }
    return m;
  }, [agenda, centerFilter, zone]);
  const weeks: DateTime[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return (
    <ScrollView contentContainerStyle={{ padding: space.sm, gap: 4 }}>
      {weeks.map((w) => (
        <View key={w[0]!.toISODate()} style={{ flexDirection: "row", gap: 4 }}>
          {w.map((d) => {
            const s = stats.get(d.toISODate()!);
            const out = d.month !== anchor.month;
            return (
              <Pressable
                key={d.toISODate()}
                onPress={() => onPressDay(d)}
                accessibilityRole="button"
                style={{ flex: 1, minHeight: 72, borderRadius: radius.sm, padding: 4, backgroundColor: c.surface, opacity: out ? 0.4 : 1, borderWidth: 1, borderColor: c.border }}
              >
                <Text style={{ color: c.text, fontWeight: "700" }}>{d.day}</Text>
                {s?.lessons ? <Text style={{ color: c.primary, fontSize: 11 }}>{s.lessons} cours</Text> : null}
                {s && s.freeMin > 0 ? <Text style={{ color: c.textMuted, fontSize: 11 }}>{Math.round(s.freeMin / 60)} h libres</Text> : null}
              </Pressable>
            );
          })}
        </View>
      ))}
    </ScrollView>
  );
}
