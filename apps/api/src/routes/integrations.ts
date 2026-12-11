import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { type AppEnv, type Deps, audit, userDb } from "../context.js";
import { sign, verifySigned } from "../crypto.js";
import { asSystem } from "../db.js";
import { pullCalendar, saveTokens, startWatch } from "../services/calendar-sync.js";

const callbackUrl = (deps: Deps) => new URL("/integrations/google/callback", deps.env.API_PUBLIC_URL).toString();
const channelToken = (deps: Deps, coachId: string) => sign(`gcal:${coachId}`, deps.env.TOKEN_ENCRYPTION_KEY);

/** Authenticated routes, mounted under /v1. */
export function integrationRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  r.get("/integrations/google", async (c) => {
    const row = await userDb(deps, c, async (tx) => {
      const [x] = await tx`
        select status, metadata, updated_at from integrations where coach_id = ${c.get("coachId")} and provider = 'google_calendar'`;
      return x;
    });
    return c.json(row ? { connected: row.status === "connected", status: row.status, updatedAt: row.updatedAt } : { connected: false });
  });

  r.post("/integrations/google/connect", async (c) => {
    const state = sign(JSON.stringify({ coachId: c.get("coachId"), exp: Date.now() + 10 * 60_000 }), deps.env.TOKEN_ENCRYPTION_KEY);
    return c.json({ url: deps.calendar.getAuthUrl(state, callbackUrl(deps)) });
  });

  r.post("/integrations/google/sync", async (c) => c.json(await pullCalendar(deps, c.get("coachId"))));

  r.delete("/integrations/google", async (c) => {
    await asSystem(deps.sql, async (tx) => {
      await tx`
        update integrations set status = 'revoked', encrypted_tokens = null, sync_state = '{}'::jsonb, updated_at = now()
        where coach_id = ${c.get("coachId")} and provider = 'google_calendar'`;
      await tx`delete from external_events where coach_id = ${c.get("coachId")}`;
    });
    await userDb(deps, c, (tx) =>
      audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "disconnect", entity: "integration", entityId: "google_calendar" }),
    );
    return c.body(null, 204);
  });

  return r;
}

/** Public routes: OAuth callback and Google push notifications. Both are authenticated by signatures. */
export function publicIntegrationRoutes(deps: Deps) {
  const r = new Hono();

  r.get("/integrations/google/callback", async (c) => {
    const raw = verifySigned(c.req.query("state") ?? "", deps.env.TOKEN_ENCRYPTION_KEY);
    const state = raw ? (JSON.parse(raw) as { coachId: string; exp: number }) : null;
    if (!state || state.exp < Date.now()) throw new HTTPException(400, { message: "Lien expiré, recommence la connexion" });
    const code = c.req.query("code");
    const back = new URL("/settings", deps.env.APP_PUBLIC_URL);
    if (!code) {
      back.searchParams.set("google", "denied");
      return c.redirect(back.toString());
    }
    const tokens = await deps.calendar.exchangeCode(code, callbackUrl(deps));
    await saveTokens(deps, state.coachId, tokens);
    await pullCalendar(deps, state.coachId);
    if (deps.env.API_PUBLIC_URL.startsWith("https://")) {
      // Google only delivers push notifications to public HTTPS addresses.
      await startWatch(deps, state.coachId, channelToken(deps, state.coachId)).catch((e) => console.error("[calendar] watch failed", e));
    }
    back.searchParams.set("google", "connected");
    return c.redirect(back.toString());
  });

  r.post("/webhooks/google-calendar", async (c) => {
    const value = verifySigned(c.req.header("x-goog-channel-token") ?? "", deps.env.TOKEN_ENCRYPTION_KEY);
    if (!value?.startsWith("gcal:")) return c.body(null, 401);
    const coachId = value.slice(5);
    if (c.req.header("x-goog-resource-state") !== "sync") {
      await pullCalendar(deps, coachId).catch((e) => console.error("[calendar] webhook sync failed", e));
    }
    return c.body(null, 204);
  });

  return r;
}

export { channelToken };
