import { serve } from "@hono/node-server";
import {
  AnthropicLlmProvider,
  FakeCalendarProvider,
  FakeLlmProvider,
  FakeMessagingProvider,
  FakeSpeechProvider,
  ElevenLabsSpeechProvider,
  WhatsAppCloudProvider,
  FakeSocialProvider,
  InstagramGraphProvider,
  FakeEmailProvider,
  FakeBillingProvider,
  FakePaymentProvider,
  StripeBillingProvider,
  GoogleCalendarProvider,
  ResendEmailProvider,
  StripeProvider,
} from "@padelcoach/integrations";
import { createApp } from "./app.js";
import { createSql } from "./db.js";
import { loadEnv } from "./env.js";
import { startJobLoop } from "./services/jobs.js";

const env = loadEnv();
const calendar =
  env.CALENDAR_PROVIDER === "google"
    ? new GoogleCalendarProvider(env.GOOGLE_CLIENT_ID!, env.GOOGLE_CLIENT_SECRET!)
    : new FakeCalendarProvider();
const payments =
  env.PAYMENT_PROVIDER === "stripe"
    ? new StripeProvider(env.STRIPE_SECRET_KEY!, env.STRIPE_WEBHOOK_SECRET!)
    : new FakePaymentProvider(`${env.API_PUBLIC_URL}/dev/checkout`);
const email =
  env.EMAIL_PROVIDER === "resend" ? new ResendEmailProvider(env.RESEND_API_KEY!, env.EMAIL_FROM) : new FakeEmailProvider(env.NODE_ENV !== "test");
const llm =
  env.LLM_PROVIDER === "anthropic"
    ? new AnthropicLlmProvider({ apiKey: env.ANTHROPIC_API_KEY, agentModel: env.LLM_MODEL, routerModel: env.LLM_ROUTER_MODEL })
    : new FakeLlmProvider();
const messaging =
  env.WHATSAPP_PROVIDER === "whatsapp" ? new WhatsAppCloudProvider(env.META_APP_SECRET!, env.META_GRAPH_VERSION) : new FakeMessagingProvider();
const speech =
  env.SPEECH_PROVIDER === "elevenlabs" ? new ElevenLabsSpeechProvider(env.ELEVENLABS_API_KEY!, env.ELEVENLABS_VOICE_ID) : new FakeSpeechProvider();
const social =
  env.INSTAGRAM_PROVIDER === "instagram" ? new InstagramGraphProvider(env.META_APP_ID!, env.META_APP_SECRET!, env.META_GRAPH_VERSION) : new FakeSocialProvider();
const billing =
  env.BILLING_PROVIDER === "stripe"
    ? new StripeBillingProvider(env.STRIPE_SECRET_KEY!, env.STRIPE_BILLING_PRICE_ID!, env.STRIPE_BILLING_WEBHOOK_SECRET!)
    : new FakeBillingProvider(`${env.API_PUBLIC_URL}/dev/billing`);
const sql = createSql(env.DATABASE_URL);
const deps = { env, sql, calendar, payments, email, llm, messaging, speech, social, billing };
const app = createApp(deps);
if (env.JOBS_INTERVAL_SECONDS > 0) startJobLoop(deps, env.JOBS_INTERVAL_SECONDS);

serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(
    `PadelCoach API on http://localhost:${info.port} (auth=${env.AUTH_MODE}, calendar=${calendar.id}, payments=${payments.id}, email=${email.id}, llm=${llm.id}, whatsapp=${messaging.id}, speech=${speech.id}, instagram=${social.id}, billing=${billing.id}, jobs=${env.JOBS_INTERVAL_SECONDS || "cron"})`,
  );
});
