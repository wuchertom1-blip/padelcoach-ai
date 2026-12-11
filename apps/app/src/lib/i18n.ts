import { createI18n, type Locale, SUPPORTED_LOCALES } from "@padelcoach/i18n";
import { getLocales } from "expo-localization";
import { initReactI18next } from "react-i18next";

const device = getLocales()[0]?.languageCode ?? "fr";
const locale: Locale = (SUPPORTED_LOCALES as readonly string[]).includes(device) ? (device as Locale) : "fr";

export const i18n = createI18n(locale, [initReactI18next]);
