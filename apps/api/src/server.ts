import { serve } from "@hono/node-server";
import { FakeCalendarProvider, GoogleCalendarProvider } from "@padelcoach/integrations";
import { createApp } from "./app.js";
import { createSql } from "./db.js";
import { loadEnv } from "./env.js";

const env = loadEnv();
const calendar =
  env.CALENDAR_PROVIDER === "google"
    ? new GoogleCalendarProvider(env.GOOGLE_CLIENT_ID!, env.GOOGLE_CLIENT_SECRET!)
    : new FakeCalendarProvider();
const sql = createSql(env.DATABASE_URL);
const app = createApp({ env, sql, calendar });

serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`PadelCoach API on http://localhost:${info.port} (auth=${env.AUTH_MODE}, calendar=${calendar.id})`);
});
