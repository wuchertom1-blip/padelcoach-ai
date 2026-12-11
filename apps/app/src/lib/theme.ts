import { useColorScheme } from "react-native";

/**
 * Design tokens. Big touch targets (min 48 px), high contrast, dark mode first:
 * the app is used one-handed between two lessons, often outdoors.
 */
const palette = {
  dark: {
    bg: "#0b1220",
    surface: "#131c2e",
    surfaceAlt: "#1b2740",
    border: "#26324a",
    text: "#f1f5f9",
    textMuted: "#94a3b8",
    primary: "#22c55e",
    primaryText: "#052e16",
    danger: "#f87171",
    warning: "#fbbf24",
    personal: "#64748b",
    gridLine: "#1e293b",
  },
  light: {
    bg: "#f8fafc",
    surface: "#ffffff",
    surfaceAlt: "#f1f5f9",
    border: "#e2e8f0",
    text: "#0f172a",
    textMuted: "#64748b",
    primary: "#16a34a",
    primaryText: "#ffffff",
    danger: "#dc2626",
    warning: "#d97706",
    personal: "#94a3b8",
    gridLine: "#e2e8f0",
  },
};

export type Colors = typeof palette.dark;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };
export const radius = { sm: 8, md: 12, lg: 16, pill: 999 };
export const font = { sm: 13, md: 15, lg: 17, xl: 22, xxl: 28 };
export const touch = 48;

export const CENTER_COLORS = ["#22c55e", "#3b82f6", "#f59e0b", "#a855f7", "#ef4444", "#14b8a6", "#ec4899", "#84cc16"];

export function useColors(): Colors {
  const scheme = useColorScheme();
  return scheme === "light" ? palette.light : palette.dark;
}

/** Hex color with alpha, e.g. withAlpha("#22c55e", 0.2). */
export function withAlpha(hex: string, alpha: number): string {
  const a = Math.round(Math.max(0, Math.min(1, alpha)) * 255)
    .toString(16)
    .padStart(2, "0");
  return `${hex}${a}`;
}
