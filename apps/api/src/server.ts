import { serve } from "@hono/node-server";
import {
  FakeCalendarProvider,
  FakeEmailProvider,
  FakePaymentProvider,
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
const sql = createSql(env.DATABASE_URL);
const deps = { env, sql, calendar, payments, email };
const app = createApp(deps);
if (env.JOBS_INTERVAL_SECONDS > 0) startJobLoop(deps, env.JOBS_INTERVAL_SECONDS);

serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(
    `PadelCoach API on http://localhost:${info.port} (auth=${env.AUTH_MODE}, calendar=${calendar.id}, payments=${payments.id}, email=${email.id}, jobs=${env.JOBS_INTERVAL_SECONDS || "cron"})`,
  );
});
