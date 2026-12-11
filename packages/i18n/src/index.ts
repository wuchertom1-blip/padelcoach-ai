import i18next, { type i18n } from "i18next";
import { fr } from "./fr.js";

export { fr };
export type { Translations } from "./fr.js";

export const SUPPORTED_LOCALES = ["fr", "es", "en"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

/** Spanish and English are wired in; until translated they fall back to French. */
export const resources = {
  fr: { translation: fr },
  es: { translation: {} },
  en: { translation: {} },
} as const;

export function createI18n(locale: Locale = "fr", plugins: Parameters<i18n["use"]>[0][] = []): i18n {
  const instance = i18next.createInstance();
  for (const p of plugins) instance.use(p);
  void instance.init({
    lng: locale,
    fallbackLng: "fr",
    resources,
    interpolation: { escapeValue: false },
    returnObjects: true,
    initAsync: false,
  });
  return instance;
}
