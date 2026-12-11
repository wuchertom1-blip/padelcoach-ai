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
  return env;
}
