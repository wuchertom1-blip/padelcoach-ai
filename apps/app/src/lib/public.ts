import AsyncStorage from "@react-native-async-storage/async-storage";
import { type StudentContact, createApiClient } from "@padelcoach/api-client";
import * as Clipboard from "expo-clipboard";
import * as WebBrowser from "expo-web-browser";
import { Linking, Platform } from "react-native";
import { config } from "./config";

/** Client for pages reachable without an account (booking link, manage link). Never sends a token. */
export const publicApi = createApiClient({ baseUrl: config.apiUrl });

/** Public web address of the app (booking links shared by coaches). */
export const appUrl = (process.env.EXPO_PUBLIC_APP_URL ?? (Platform.OS === "web" ? globalThis.location?.origin : "") ?? "").replace(/\/$/, "");

export const bookingLinkFor = (slug: string) => `${appUrl || "https://padelcoach.app"}/c/${slug}`;

const CONTACT_KEY = "padelcoach.studentContact";

export async function loadContact(): Promise<StudentContact | null> {
  const raw = await AsyncStorage.getItem(CONTACT_KEY);
  return raw ? (JSON.parse(raw) as StudentContact) : null;
}

export async function saveContact(c: StudentContact | null): Promise<void> {
  if (c) await AsyncStorage.setItem(CONTACT_KEY, JSON.stringify(c));
  else await AsyncStorage.removeItem(CONTACT_KEY);
}

/** Payment pages and .ics files: same tab on the web (so the return URL lands back here), in-app browser on mobile. */
export async function openExternal(url: string, sameTab = true): Promise<void> {
  if (Platform.OS === "web") {
    if (sameTab) globalThis.location.assign(url);
    else globalThis.open(url, "_blank", "noopener");
    return;
  }
  if (url.endsWith("/ics")) await Linking.openURL(url);
  else await WebBrowser.openBrowserAsync(url);
}

export async function copy(text: string): Promise<void> {
  await Clipboard.setStringAsync(text);
}

export function randomKey(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
