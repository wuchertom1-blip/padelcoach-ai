import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(8787),
  /** Public URL of this API (used for OAuth callbacks and webhooks). */
  API_PUBLIC_URL: z.string().url().default("http://localhost:8787"),
  /** Where the browser goes back after connecting Google. */
  APP_PUBLIC_URL: z.string().url().default("http://localhost:8081"),
  /** Postgres connection as the table owner (Supabase: the "postgres" role, pooled URL). */
  DATABASE_URL: z.string().min(1),
  /** Supabase project URL, used to verify user JWTs with the project's JWKS. */
  SUPABASE_URL: z.string().url().optional(),
  /** Legacy HS256 JWT secret (Supabase projects that still use it, and tests). */
  SUPABASE_JWT_SECRET: z.string().optional(),
  /** "dev" accepts the x-dev-user-id header. Refused in production. */
  AUTH_MODE: z.enum(["supabase", "dev"]).default("supabase"),
  /** 32-byte key, base64, for encrypting integration tokens at rest. */
  TOKEN_ENCRYPTION_KEY: z.string().min(1),
  CALENDAR_PROVIDER: z.enum(["google", "fake"]).default("fake"),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  CORS_ORIGINS: z.string().default("http://localhost:8081,http://localhost:19006"),
  /** "fake" = sandbox checkout page served by this API (dev, tests, demo). */
  PAYMENT_PROVIDER: z.enum(["stripe", "fake"]).default("fake"),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  /** Platform commission on online payments, in basis points (100 = 1 %). */
  PLATFORM_FEE_BP: z.coerce.number().int().min(0).max(3000).default(0),
  EMAIL_PROVIDER: z.enum(["resend", "fake"]).default("fake"),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("PadelCoach AI <reservations@padelcoach.app>"),
  /** Bearer secret for POST /internal/jobs/run (external cron). */
  CRON_SECRET: z.string().min(16).optional(),
  /** Run reminders / hold expiry inside the API process every N seconds (0 = off). */
  JOBS_INTERVAL_SECONDS: z.coerce.number().int().min(0).default(0),
  /** "fake" = rule-based assistant (demo without a key, tests). "anthropic" = Claude. */
  LLM_PROVIDER: z.enum(["anthropic", "fake"]).default("fake"),
  /** Optional: without it the Anthropic SDK uses its other credential sources (e.g. `ant auth login`). */
  ANTHROPIC_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().default("claude-opus-5-5"),
  /** Model of the orchestrator (routing only). */
  LLM_ROUTER_MODEL: z.string().default("claude-opus-5-5"),
  /** "fake" = sandbox (messages kept in memory, simulator in the app). "whatsapp" = Cloud API. */
  WHATSAPP_PROVIDER: z.enum(["whatsapp", "fake"]).default("fake"),
  /** Meta app secret: webhook signatures (X-Hub-Signature-256) and the Embedded Signup code exchange. */
  META_APP_SECRET: z.string().optional(),
  META_APP_ID: z.string().optional(),
  /** Embedded Signup configuration id (Meta app → Facebook Login for Business → Configurations). */
  META_SIGNUP_CONFIG_ID: z.string().optional(),
  /** Token Meta sends back when verifying the webhook URL (GET hub.challenge). */
  WHATSAPP_VERIFY_TOKEN: z.string().optional(),
  META_GRAPH_VERSION: z.string().default("v26.0"),
  /** "fake" = sandbox (nothing is published). "instagram" = Instagram Graph API (uses META_APP_ID / META_APP_SECRET). */
  INSTAGRAM_PROVIDER: z.enum(["instagram", "fake"]).default("fake"),
  /** The coach's own subscription (Stripe Billing on the platform account). */
  BILLING_PROVIDER: z.enum(["stripe", "fake"]).default("fake"),
  STRIPE_BILLING_PRICE_ID: z.string().optional(),
  STRIPE_BILLING_WEBHOOK_SECRET: z.string().optional(),
  /** Shown in the app and on the landing page. */
  PLAN_PRICE_LABEL: z.string().default("29 € / mois"),
  TRIAL_DAYS: z.coerce.number().int().min(0).max(90).default(14),
  /** Days of read-only grace after a failed payment before writes are blocked. */
  BILLING_GRACE_DAYS: z.coerce.number().int().min(0).max(30).default(7),
  /** Voice notes: "fake" reads the audio as text (sandbox). */
  SPEECH_PROVIDER: z.enum(["elevenlabs", "fake"]).default("fake"),
  ELEVENLABS_API_KEY: z.string().optional(),
  ELEVENLABS_VOICE_ID: z.string().default("21m00Tcm4TlvDq8ikWAM"),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const env = envSchema.parse(source);
  if (env.NODE_ENV === "production" && env.AUTH_MODE === "dev") {
    throw new Error("AUTH_MODE=dev is not allowed in production");
  }
  if (env.AUTH_MODE === "supabase" && !env.SUPABASE_URL && !env.SUPABASE_JWT_SECRET) {
    throw new Error("Set SUPABASE_URL (JWKS) or SUPABASE_JWT_SECRET to verify user tokens");
  }
  if (env.CALENDAR_PROVIDER === "google" && (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET)) {
    throw new Error("CALENDAR_PROVIDER=google needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET");
  }
  if (env.PAYMENT_PROVIDER === "stripe" && (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET)) {
    throw new Error("PAYMENT_PROVIDER=stripe needs STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET");
  }
  if (env.EMAIL_PROVIDER === "resend" && !env.RESEND_API_KEY) {
    throw new Error("EMAIL_PROVIDER=resend needs RESEND_API_KEY");
  }
  if (env.WHATSAPP_PROVIDER === "whatsapp" && (!env.META_APP_SECRET || !env.WHATSAPP_VERIFY_TOKEN)) {
    throw new Error("WHATSAPP_PROVIDER=whatsapp needs META_APP_SECRET and WHATSAPP_VERIFY_TOKEN");
  }
  if (env.BILLING_PROVIDER === "stripe" && (!env.STRIPE_SECRET_KEY || !env.STRIPE_BILLING_PRICE_ID || !env.STRIPE_BILLING_WEBHOOK_SECRET)) {
    throw new Error("BILLING_PROVIDER=stripe needs STRIPE_SECRET_KEY, STRIPE_BILLING_PRICE_ID and STRIPE_BILLING_WEBHOOK_SECRET");
  }
  if (env.INSTAGRAM_PROVIDER === "instagram" && (!env.META_APP_ID || !env.META_APP_SECRET)) {
    throw new Error("INSTAGRAM_PROVIDER=instagram needs META_APP_ID and META_APP_SECRET");
  }
  if (env.SPEECH_PROVIDER === "elevenlabs" && !env.ELEVENLABS_API_KEY) {
    throw new Error("SPEECH_PROVIDER=elevenlabs needs ELEVENLABS_API_KEY");
  }
  if (env.NODE_ENV === "production" && (env.PAYMENT_PROVIDER === "fake" || env.EMAIL_PROVIDER === "fake")) {
    console.warn("⚠️  Fake payment or email provider in production: nothing real is charged or sent.");
  }
  return env;
}
