import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Resvg } from "@resvg/resvg-js";
import { DateTime } from "luxon";
import satori from "satori";

/**
 * Free-slots visuals for Instagram: 1080×1920 (story) or 1080×1350 (post), in the coach's colour.
 * Satori lays out the elements (flexbox), resvg renders the PNG. Text only (no emoji font bundled).
 */

const require = createRequire(import.meta.url);
let fonts: { name: string; data: Buffer; weight: 400 | 700 | 800; style: "normal" }[] | null = null;
function loadFonts() {
  if (!fonts) {
    const file = (w: number) => readFileSync(require.resolve(`@fontsource/inter/files/inter-latin-${w}-normal.woff`));
    fonts = [
      { name: "Inter", data: file(400), weight: 400, style: "normal" },
      { name: "Inter", data: file(700), weight: 700, style: "normal" },
      { name: "Inter", data: file(800), weight: 800, style: "normal" },
    ];
  }
  return fonts;
}

export type VisualFormat = "story" | "post";
export const VISUAL_SIZE: Record<VisualFormat, { width: number; height: number }> = {
  story: { width: 1080, height: 1920 },
  post: { width: 1080, height: 1350 },
};

export interface VisualInput {
  format: VisualFormat;
  coachName: string;
  color: string;
  title: string;
  /** Shown at the bottom ("Réserve sur padelcoach.app/c/max"). */
  footer: string;
  slots: { startsAt: string; centerName: string }[];
  zone: string;
}

type El = { type: string; props: { style?: Record<string, unknown>; children?: unknown } };
const h = (type: string, style: Record<string, unknown>, children?: unknown): El => ({ type, props: { style, children } });

/** Readable text colour on the coach's colour. */
function onColor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#ffffff";
  const n = Number.parseInt(m[1]!, 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6 ? "#1E1A14" : "#ffffff";
}

export function groupSlots(slots: VisualInput["slots"], zone: string, maxDays: number) {
  const days = new Map<string, Map<string, string[]>>();
  for (const s of [...slots].sort((a, b) => a.startsAt.localeCompare(b.startsAt))) {
    const dt = DateTime.fromISO(s.startsAt, { zone }).setLocale("fr");
    const day = dt.toFormat("cccc d LLLL");
    const centers = days.get(day) ?? new Map<string, string[]>();
    const list = centers.get(s.centerName) ?? [];
    const label = dt.toFormat(dt.minute ? "H'h'mm" : "H'h'");
    if (!list.includes(label)) list.push(label);
    centers.set(s.centerName, list);
    days.set(day, centers);
  }
  return [...days].slice(0, maxDays).map(([day, centers]) => ({
    day: day.charAt(0).toUpperCase() + day.slice(1),
    centers: [...centers].map(([name, times]) => ({ name, times: times.slice(0, 8) })),
  }));
}

export async function renderSlotsVisual(input: VisualInput): Promise<Buffer> {
  const { width, height } = VISUAL_SIZE[input.format];
  const fg = onColor(input.color);
  const maxDays = input.format === "story" ? 7 : 5;
  const days = groupSlots(input.slots, input.zone, maxDays);
  const big = input.format === "story";
  const pad = 72;
  const tree = h("div", { width, height, display: "flex", backgroundColor: "#0F2A1C", color: "#F4EDE1", fontFamily: "Inter" }, [
    h("div", { display: "flex", flexDirection: "column", width: width - 2 * pad, height: height - 2 * pad, margin: pad }, [
      h("div", { display: "flex", flexDirection: "column", backgroundColor: input.color, color: fg, borderRadius: 40, padding: "48px 56px", marginBottom: 48 }, [
        h("div", { fontSize: 34, fontWeight: 700, opacity: 0.85 }, input.coachName),
        h("div", { fontSize: big ? 84 : 72, fontWeight: 800, lineHeight: 1.05, marginTop: 12 }, input.title),
      ]),
      h(
        "div",
        { display: "flex", flexDirection: "column", flexGrow: 1, gap: big ? 34 : 26 },
        days.length
          ? days.map((d) =>
              h("div", { display: "flex", flexDirection: "column", gap: 10 }, [
                h("div", { fontSize: big ? 46 : 40, fontWeight: 800, color: input.color }, d.day),
                ...d.centers.map((c) =>
                  h("div", { display: "flex", flexDirection: "row", alignItems: "baseline", gap: 18 }, [
                    h("div", { fontSize: big ? 36 : 32, fontWeight: 700, color: "#D8E2D6" }, c.name),
                    h("div", { fontSize: big ? 40 : 34, fontWeight: 700 }, c.times.join("  ·  ")),
                  ]),
                ),
              ]),
            )
          : [h("div", { fontSize: 48, fontWeight: 700, color: "#D8E2D6" }, "Complet cette semaine, merci à tous !")],
      ),
      h("div", { display: "flex", backgroundColor: "#173A28", borderRadius: 32, padding: "36px 44px", fontSize: 36, fontWeight: 700 }, input.footer),
    ]),
  ]);
  const svg = await satori(tree as never, { width, height, fonts: loadFonts() });
  return new Resvg(svg, { fitTo: { mode: "width", value: width } }).render().asPng();
}
