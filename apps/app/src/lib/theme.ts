import { useColorScheme } from "react-native";

/**
 * Design tokens: "terre battue". Cream paper, clay orange, deep court green, as on a clay court in spring.
 * Big touch targets (min 48 px), high contrast (every text pair ≥ 4.5:1), light and dark themes.
 */
const palette = {
  dark: {
    bg: "#0F1712",
    surface: "#16211A",
    surfaceAlt: "#1E2C23",
    border: "#2C3D32",
    text: "#F2EBDD",
    textMuted: "#A9B2A3",
    primary: "#E07A4A",
    primaryText: "#1F0C04",
    danger: "#F08A80",
    warning: "#E8B04B",
    personal: "#6E7A70",
    gridLine: "#1F2B23",
    /** Navigation (sidebar, tab bar): deep court green. */
    nav: "#0B2A1B",
    navText: "#F2EBDD",
    navMuted: "#8FAA97",
    navActive: "#E8956C",
    /** Text on a colored agenda block. */
    onBlock: "#1E1A14",
  },
  light: {
    bg: "#F4EDE1",
    surface: "#FFFBF4",
    surfaceAlt: "#EDE3D3",
    border: "#DDD0BC",
    text: "#1E2A22",
    textMuted: "#6B6558",
    primary: "#B4441B",
    primaryText: "#FFFFFF",
    danger: "#A61B1B",
    warning: "#8A5A00",
    personal: "#A39886",
    gridLine: "#E6DCCB",
    nav: "#0F3B26",
    navText: "#F4EDE1",
    navMuted: "#9DB8A6",
    navActive: "#E8956C",
    onBlock: "#1E1A14",
  },
};

export type Colors = typeof palette.dark;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };
export const radius = { sm: 6, md: 10, lg: 12, pill: 999 };
/** Serif for titles (Fraunces, loaded in the root layout); body text keeps the system font. */
export const headingFont = "Fraunces_600SemiBold";
export const font = { sm: 13, md: 15, lg: 17, xl: 22, xxl: 28 };
export const touch = 48;

/** Club colors: earthy tones, all readable with dark text (onBlock). */
export const CENTER_COLORS = ["#D9774B", "#4E9A6B", "#D4A246", "#6F8FB8", "#A87AA8", "#4FA3A0", "#D08A80", "#C9B48A"];

export function useColors(): Colors {
  const scheme = useColorScheme();
  return scheme === "light" ? palette.light : palette.dark;
}

/** Hex color with alpha, e.g. withAlpha("#D9774B", 0.2). */
export function withAlpha(hex: string, alpha: number): string {
  const a = Math.round(Math.max(0, Math.min(1, alpha)) * 255)
    .toString(16)
    .padStart(2, "0");
  return `${hex}${a}`;
}
