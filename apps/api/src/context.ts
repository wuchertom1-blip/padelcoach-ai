import type { BillingProvider, CalendarProvider, EmailProvider, LlmProvider, MessagingProvider, PaymentProvider, SocialProvider, SpeechProvider } from "@padelcoach/integrations";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { z } from "zod";
import type { AuthVars } from "./auth.js";
import { type Sql, type Tx, asUser } from "./db.js";
import type { Env } from "./env.js";

export interface Deps {
  env: Env;
  sql: Sql;
  calendar: CalendarProvider;
  payments: PaymentProvider;
  email: EmailProvider;
  llm: LlmProvider;
  messaging: MessagingProvider;
  speech: SpeechProvider;
  social: SocialProvider;
  billing: BillingProvider;
}

export type AppEnv = { Variables: AuthVars & { coachId: string } };
export type Ctx = Context<AppEnv>;

export function parse<S extends z.ZodType>(schema: S, data: unknown): z.infer<S> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new HTTPException(400, {
      message: "Données invalides",
      cause: r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  return r.data;
}

export async function body<S extends z.ZodType>(c: Ctx, schema: S): Promise<z.infer<S>> {
  let json: unknown;
  try {
    json = await c.req.json();
  } catch {
    throw new HTTPException(400, { message: "JSON invalide" });
  }
  return parse(schema, json);
}

/** Runs queries as the signed-in user (RLS applies). */
export function userDb<T>(deps: Deps, c: Ctx, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return asUser(deps.sql, c.get("userId"), fn);
}

export async function audit(
  tx: Tx,
  entry: { coachId: string; userId: string; action: string; entity: string; entityId?: string | null; before?: unknown; after?: unknown },
): Promise<void> {
  await tx`
    insert into audit_logs (coach_id, actor_profile_id, actor_kind, action, entity, entity_id, before, after)
    values (${entry.coachId}, ${entry.userId}, 'human', ${entry.action}, ${entry.entity}, ${entry.entityId ?? null},
            ${entry.before === undefined ? null : tx.json(entry.before as never)},
            ${entry.after === undefined ? null : tx.json(entry.after as never)})`;
}

export function notFound(what = "Élément"): never {
  throw new HTTPException(404, { message: `${what} introuvable` });
}
