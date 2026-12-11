import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { type JWTPayload, createRemoteJWKSet, jwtVerify } from "jose";
import { sign, verifySigned } from "./crypto.js";
import type { Env } from "./env.js";

export interface AuthVars {
  userId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Verifies the Supabase access token (asymmetric JWKS, or the legacy HS256 secret).
 * In AUTH_MODE=dev (never in production) the x-dev-user-id header is trusted, for local demo and e2e tests.
 */
export function authMiddleware(env: Env): MiddlewareHandler<{ Variables: AuthVars }> {
  const jwks = env.SUPABASE_URL ? createRemoteJWKSet(new URL("/auth/v1/.well-known/jwks.json", env.SUPABASE_URL)) : null;
  const secret = env.SUPABASE_JWT_SECRET ? new TextEncoder().encode(env.SUPABASE_JWT_SECRET) : null;

  return async (c, next) => {
    const internal = c.req.header("x-internal-auth");
    if (internal) {
      const userId = readInternalToken(env, internal);
      if (!userId) throw new HTTPException(401, { message: "Session invalide ou expirée" });
      c.set("userId", userId);
      return next();
    }
    if (env.AUTH_MODE === "dev") {
      const devUser = c.req.header("x-dev-user-id");
      if (devUser && UUID.test(devUser)) {
        c.set("userId", devUser);
        return next();
      }
    }
    const header = c.req.header("authorization");
    const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) throw new HTTPException(401, { message: "Connexion requise" });

    let payload: JWTPayload | null = null;
    try {
      if (secret) payload = (await jwtVerify(token, secret, { audience: "authenticated" })).payload;
    } catch {
      payload = null;
    }
    if (!payload && jwks) {
      try {
        payload = (await jwtVerify(token, jwks, { audience: "authenticated" })).payload;
      } catch {
        payload = null;
      }
    }
    if (!payload?.sub || !UUID.test(payload.sub)) throw new HTTPException(401, { message: "Session invalide ou expirée" });
    c.set("userId", payload.sub);
    return next();
  };
}

/**
 * Short-lived credential the API gives itself to act for a user outside an HTTP request of theirs
 * (the coach's WhatsApp messages to his assistant number, automations). Same rights and RLS as the user.
 */
export function internalToken(env: Pick<Env, "TOKEN_ENCRYPTION_KEY">, userId: string, ttlMs = 5 * 60_000): string {
  return sign(`internal:${userId}:${Date.now() + ttlMs}`, env.TOKEN_ENCRYPTION_KEY);
}

function readInternalToken(env: Env, token: string): string | null {
  const v = verifySigned(token, env.TOKEN_ENCRYPTION_KEY);
  const m = v ? /^internal:([0-9a-f-]{36}):(\d+)$/i.exec(v) : null;
  if (!m || Number(m[2]) < Date.now() || !UUID.test(m[1]!)) return null;
  return m[1]!;
}
