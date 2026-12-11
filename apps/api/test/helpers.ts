import { randomBytes, randomUUID } from "node:crypto";
import {
  FakeBillingProvider,
  FakeCalendarProvider,
  FakeEmailProvider,
  FakeLlmProvider,
  FakeMessagingProvider,
  FakePaymentProvider,
  FakeSocialProvider,
  FakeSpeechProvider,
} from "@padelcoach/integrations";
import { createApp } from "../src/app.js";
import type { Deps } from "../src/context.js";
import { createSql } from "../src/db.js";
import { loadEnv } from "../src/env.js";
import { TEST_DATABASE_URL } from "./global-setup.js";

export function setupTestApp() {
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: TEST_DATABASE_URL,
    AUTH_MODE: "dev",
    SUPABASE_JWT_SECRET: "test-secret-test-secret-test-secret-123",
    TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    CALENDAR_PROVIDER: "fake",
    API_PUBLIC_URL: "http://localhost:8787",
  });
  const sql = createSql(env.DATABASE_URL);
  const calendar = new FakeCalendarProvider();
  const payments = new FakePaymentProvider();
  const email = new FakeEmailProvider();
  const llm = new FakeLlmProvider();
  const messaging = new FakeMessagingProvider();
  const speech = new FakeSpeechProvider();
  const social = new FakeSocialProvider();
  const billing = new FakeBillingProvider();
  const deps: Deps = { env, sql, calendar, payments, email, llm, messaging, speech, social, billing };
  const app = createApp(deps);

  /** Creates an auth user (+ profile through the trigger), optionally with a coach space. */
  async function createUser(opts: { coach?: boolean } = {}) {
    const id = randomUUID();
    await sql`insert into auth.users (id, email) values (${id}, ${`${id}@test.local`})`;
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await app.request(path, {
        method,
        headers: { "x-dev-user-id": id, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    };
    let coachId: string | null = null;
    if (opts.coach) {
      const r = await call("POST", "/v1/coach", { displayName: "Coach", slug: `coach-${id.slice(0, 8)}` });
      if (r.status !== 201) throw new Error(`coach creation failed: ${JSON.stringify(r.body)}`);
      coachId = r.body.id;
    }
    return { id, coachId, call };
  }

    /** Unauthenticated request (public booking pages). */
  const pub = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: any = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: res.status, body: parsed, headers: res.headers };
  };

  return { app, sql, calendar, payments, email, llm, messaging, speech, social, billing, deps, createUser, pub, close: () => sql.end() };
}
