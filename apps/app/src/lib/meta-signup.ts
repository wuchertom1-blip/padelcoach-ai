import { Platform } from "react-native";

/**
 * Meta Embedded Signup (web): the coach logs in with Facebook, picks or creates his WhatsApp Business
 * account and number (coexistence: keeps the WhatsApp Business app). Returns the code to exchange on the API.
 */
export interface SignupResult {
  code: string;
  phoneNumberId: string;
  wabaId: string;
}

declare global {
  // eslint-disable-next-line no-var
  var FB: any;
  // eslint-disable-next-line no-var
  var fbAsyncInit: (() => void) | undefined;
}

function loadSdk(appId: string, version: string): Promise<void> {
  if (globalThis.FB) return Promise.resolve();
  return new Promise((resolve, reject) => {
    globalThis.fbAsyncInit = () => {
      globalThis.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version });
      resolve();
    };
    const s = document.createElement("script");
    s.src = "https://connect.facebook.net/fr_FR/sdk.js";
    s.async = true;
    s.crossOrigin = "anonymous";
    s.onerror = () => reject(new Error("Impossible de charger Facebook"));
    document.body.appendChild(s);
  });
}

export async function embeddedSignup(cfg: { appId: string; configId: string; version: string }): Promise<SignupResult> {
  if (Platform.OS !== "web") throw new Error("La connexion du numéro se fait depuis la version PC (navigateur).");
  await loadSdk(cfg.appId, cfg.version);
  let ids: { phoneNumberId: string; wabaId: string } | null = null;
  const onMessage = (event: MessageEvent) => {
    if (!String(event.origin).endsWith("facebook.com")) return;
    try {
      const data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
      if (data?.type === "WA_EMBEDDED_SIGNUP" && data.data?.phone_number_id) {
        ids = { phoneNumberId: String(data.data.phone_number_id), wabaId: String(data.data.waba_id) };
      }
    } catch {
      /* other messages */
    }
  };
  window.addEventListener("message", onMessage);
  try {
    const code: string = await new Promise((resolve, reject) => {
      globalThis.FB.login(
        (response: any) => (response?.authResponse?.code ? resolve(response.authResponse.code) : reject(new Error("Connexion annulée"))),
        {
          config_id: cfg.configId,
          response_type: "code",
          override_default_response_type: true,
          extras: { setup: {}, featureType: "whatsapp_business_app_onboarding", sessionInfoVersion: "3" },
        },
      );
    });
    // The ids arrive by postMessage, sometimes just after the login callback.
    for (let i = 0; i < 20 && !ids; i++) await new Promise((r) => setTimeout(r, 150));
    if (!ids) throw new Error("Numéro WhatsApp non reçu : recommence");
    return { code, ...(ids as { phoneNumberId: string; wabaId: string }) };
  } finally {
    window.removeEventListener("message", onMessage);
  }
}
