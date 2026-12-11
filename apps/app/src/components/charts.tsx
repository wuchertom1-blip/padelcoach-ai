import { useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import Svg, { Circle, G, Line, Path, Polygon, Text as SvgText } from "react-native-svg";
import { font, radius, space, useColors, withAlpha } from "../lib/theme";

/**
 * Small charts drawn with react-native-svg (iOS, Android, web).
 * Single-hue marks (the app's primary green), recessive hairline grid, text in text colors,
 * values available on tap/hover and as text for screen readers.
 */

/** SVG text defaults to a serif font on the web: use the UI font. */
const SVG_FONT = Platform.OS === "web" ? "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" : undefined;

/** Rounded data-end, square at the baseline. */
function columnPath(x: number, y: number, w: number, h: number, r = 4): string {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h} L${x},${y + rr} Q${x},${y} ${x + rr},${y} L${x + w - rr},${y} Q${x + w},${y} ${x + w},${y + rr} L${x + w},${y + h} Z`;
}

export function ColumnChart({
  data,
  height = 140,
  unit,
  testID,
}: {
  data: { label: string; value: number; detail?: string }[];
  height?: number;
  unit: (v: number) => string;
  testID?: string;
}) {
  const c = useColors();
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.value));
  const top = 18;
  const bottom = 20;
  const plotH = height - top - bottom;
  const slot = data.length ? width / data.length : 0;
  const barW = Math.min(24, Math.max(4, slot - 6));
  const last = data.length - 1;
  const shown = active ?? last;
  return (
    <View
      testID={testID}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      accessible
      accessibilityLabel={data.map((d) => `${d.label} : ${unit(d.value)}`).join(", ")}
    >
      {width > 0 ? (
        <Svg width={width} height={height}>
          <Line x1={0} x2={width} y1={top + plotH} y2={top + plotH} stroke={c.border} strokeWidth={1} />
          {data.map((d, i) => {
            const h = (d.value / max) * plotH;
            const x = i * slot + (slot - barW) / 2;
            return (
              <G key={d.label}>
                {h > 0 ? (
                  <Path d={columnPath(x, top + plotH - h, barW, h)} fill={c.primary} opacity={active === null || active === i ? 1 : 0.45} />
                ) : null}
                {i === shown && d.value > 0 ? (
                  <SvgText fontFamily={SVG_FONT} x={x + barW / 2} y={top + plotH - h - 5} fontSize={11} fontWeight="600" fill={c.text} textAnchor="middle">
                    {String(d.value)}
                  </SvgText>
                ) : null}
                {i % 2 === last % 2 ? (
                  <SvgText fontFamily={SVG_FONT} x={x + barW / 2} y={height - 5} fontSize={10} fill={c.textMuted} textAnchor="middle">
                    {d.label}
                  </SvgText>
                ) : null}
              </G>
            );
          })}
        </Svg>
      ) : (
        <View style={{ height }} />
      )}
      {/* Hit targets wider than the marks: tap on mobile, hover on PC. */}
      <View style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, flexDirection: "row" }}>
        {data.map((d, i) => (
          <Pressable
            key={d.label}
            style={{ flex: 1 }}
            onPress={() => setActive(active === i ? null : i)}
            onHoverIn={() => setActive(i)}
            onHoverOut={() => setActive(null)}
            accessibilityLabel={`${d.label} : ${unit(d.value)}`}
          />
        ))}
      </View>
      <Text style={{ color: c.textMuted, fontSize: font.sm, marginTop: space.xs }}>
        {data[shown] ? `${data[shown]!.detail ?? data[shown]!.label} : ${unit(data[shown]!.value)}` : ""}
      </Text>
    </View>
  );
}

/**
 * Radar of the current level per category (1–5), with where the student started as a dashed reference.
 * Needs at least 3 axes to be readable; below that, use the list.
 */
export function Radar({
  axes,
  size = 280,
  testID,
  labels,
}: {
  axes: { label: string; current: number; start?: number }[];
  size?: number;
  testID?: string;
  labels: { current: string; start: string };
}) {
  const c = useColors();
  const n = axes.length;
  const cx = size / 2;
  const cy = size / 2;
  const rMax = size / 2 - 44;
  const point = (i: number, v: number) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
    const r = (Math.max(0, Math.min(5, v)) / 5) * rMax;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as const;
  };
  const poly = (vals: number[]) => vals.map((v, i) => point(i, v).join(",")).join(" ");
  const hasStart = axes.some((a) => a.start !== undefined && a.start !== a.current);
  return (
    <View testID={testID} style={{ alignItems: "center", gap: space.sm }} accessible accessibilityLabel={axes.map((a) => `${a.label} ${a.current} sur 5`).join(", ")}>
      <Svg width={size} height={size}>
        {[1, 2, 3, 4, 5].map((ring) => (
          <Polygon key={ring} points={poly(axes.map(() => ring))} fill="none" stroke={c.border} strokeWidth={1} />
        ))}
        {axes.map((a, i) => {
          const [x, y] = point(i, 5);
          const [lx, ly] = point(i, 6.1);
          return (
            <G key={a.label}>
              <Line x1={cx} y1={cy} x2={x} y2={y} stroke={c.border} strokeWidth={1} />
              <SvgText fontFamily={SVG_FONT} x={lx} y={ly + 4} fontSize={11} fill={c.textMuted} textAnchor={Math.abs(lx - cx) < 8 ? "middle" : lx > cx ? "start" : "end"}>
                {a.label}
              </SvgText>
            </G>
          );
        })}
        {hasStart ? (
          <Polygon points={poly(axes.map((a) => a.start ?? a.current))} fill="none" stroke={c.textMuted} strokeWidth={1.5} strokeDasharray="6,4" />
        ) : null}
        <Polygon points={poly(axes.map((a) => a.current))} fill={withAlpha(c.primary, 0.12)} stroke={c.primary} strokeWidth={2} strokeLinejoin="round" />
        {axes.map((a, i) => {
          const [x, y] = point(i, a.current);
          return <Circle key={a.label} cx={x} cy={y} r={4} fill={c.primary} stroke={c.surface} strokeWidth={2} />;
        })}
      </Svg>
      {hasStart ? (
        <View style={{ flexDirection: "row", gap: space.lg }}>
          <Legend color={c.primary} label={labels.current} />
          <Legend color={c.textMuted} label={labels.start} dashed />
        </View>
      ) : null}
    </View>
  );
}

function Legend({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
      <Svg width={18} height={8}>
        <Line x1={1} x2={17} y1={4} y2={4} stroke={color} strokeWidth={dashed ? 1.5 : 2} strokeDasharray={dashed ? "4,3" : undefined} />
      </Svg>
      <Text style={{ color: c.textMuted, fontSize: font.sm }}>{label}</Text>
    </View>
  );
}

/** One small line per category (small multiples instead of a 12-colour line chart). */
export function Sparkline({ values, width = 96, height = 28 }: { values: number[]; width?: number; height?: number }) {
  const c = useColors();
  if (values.length === 0) return <View style={{ width, height }} />;
  const pad = 4;
  const x = (i: number) => (values.length === 1 ? width / 2 : pad + (i * (width - 2 * pad)) / (values.length - 1));
  const y = (v: number) => pad + ((5 - v) / 4) * (height - 2 * pad);
  const d = values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ");
  return (
    <Svg width={width} height={height}>
      <Path d={d} stroke={c.primary} strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <Circle cx={x(values.length - 1)} cy={y(values.at(-1)!)} r={4} fill={c.primary} stroke={c.surface} strokeWidth={2} />
    </Svg>
  );
}

/** Horizontal meter 0–1 (fill rate). */
export function Meter({ value, testID }: { value: number; testID?: string }) {
  const c = useColors();
  return (
    <View testID={testID} style={{ height: 10, borderRadius: radius.pill, backgroundColor: c.surfaceAlt, overflow: "hidden" }}>
      <View style={{ width: `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`, height: "100%", backgroundColor: c.primary, borderRadius: radius.pill }} />
    </View>
  );
}

/** Rating 1–5 as five dots (read-only), with the number for screen readers. */
export function RatingDots({ value }: { value: number }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: "row", gap: 3 }} accessible accessibilityLabel={`${value} sur 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <View key={i} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: i <= Math.round(value) ? c.primary : c.surfaceAlt }} />
      ))}
    </View>
  );
}

