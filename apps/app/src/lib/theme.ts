import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";
import { useColorScheme } from "react-native";

/**
 * Design tokens: black and white, with a clay-orange accent (active menu item).
 * Big touch targets (min 48 px), high contrast (every text pair ≥ 4.5:1), light and dark themes.
 */
const palette = {
  dark: {
    bg: "#0E0E0E",
    surface: "#171717",
    surfaceAlt: "#222222",
    border: "#2E2E2E",
    text: "#FAFAFA",
    textMuted: "#A3A3A3",
    primary: "#FAFAFA",
    primaryText: "#0E0E0E",
    danger: "#F08A80",
    warning: "#E8B04B",
    personal: "#6B6B6B",
    gridLine: "#1F1F1F",
    /** Navigation (sidebar, tab bar). */
    nav: "#000000",
    navText: "#FAFAFA",
    navMuted: "#9A9A9A",
    navActive: "#E8956C",
    /** Text on a colored agenda block. */
    onBlock: "#141414",
  },
  light: {
    bg: "#F4F4F3",
    surface: "#FFFFFF",
    surfaceAlt: "#EDEDEC",
    border: "#DEDEDC",
    text: "#111111",
    textMuted: "#5E5E5E",
    primary: "#111111",
    primaryText: "#FFFFFF",
    danger: "#A61B1B",
    warning: "#8A5A00",
    personal: "#A3A3A3",
    gridLine: "#E7E7E5",
    nav: "#111111",
    navText: "#FFFFFF",
    navMuted: "#A3A3A3",
    navActive: "#E8956C",
    onBlock: "#141414",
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
export const CENTER_COLORS = ["#D9774B", "#6F8FB8", "#D4A246", "#A87AA8", "#4FA3A0", "#D08A80", "#C9B48A", "#4E9A6B"];

/** Theme chosen in the settings: follow the device (auto), or always light / dark. Kept on the device. */
export type ThemePreference = "auto" | "light" | "dark";
const THEME_KEY = "padelcoach.theme";
let preference: ThemePreference = "auto";
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const getPreference = () => preference;

export function setThemePreference(p: ThemePreference): void {
  preference = p;
  listeners.forEach((fn) => fn());
  void AsyncStorage.setItem(THEME_KEY, p).catch(() => undefined);
}

/** Reads the saved choice once at start-up. */
export async function loadThemePreference(): Promise<void> {
  const saved = await AsyncStorage.getItem(THEME_KEY).catch(() => null);
  if (saved === "light" || saved === "dark" || saved === "auto") setThemePreference(saved);
}

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribe, getPreference, getPreference);
}

/** The scheme actually shown: the user's choice, or the device setting in auto mode. */
export function useScheme(): "light" | "dark" {
  const device = useColorScheme();
  const p = useThemePreference();
  if (p !== "auto") return p;
  return device === "light" ? "light" : "dark";
}

export function useColors(): Colors {
  return useScheme() === "light" ? palette.light : palette.dark;
}

/** Hex color with alpha, e.g. withAlpha("#D9774B", 0.2). */
export function withAlpha(hex: string, alpha: number): string {
  const a = Math.round(Math.max(0, Math.min(1, alpha)) * 255)
    .toString(16)
    .padStart(2, "0");
  return `${hex}${a}`;
}
