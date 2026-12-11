import { Hono, type MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { authMiddleware } from "./auth.js";
import type { AppEnv, Deps } from "./context.js";
import { asUser } from "./db.js";
import { agendaRoutes } from "./routes/agenda.js";
import { aiRoutes } from "./routes/ai.js";
import { bookingRoutes } from "./routes/bookings.js";
import { dashboardRoutes } from "./routes/dashboard.js";
import { paymentPublicRoutes } from "./routes/payments-public.js";
import { publicRoutes } from "./routes/public.js";
import { studentRoutes as studentSpaceRoutes } from "./routes/student.js";
import { availabilityRoutes } from "./routes/availability.js";
import { centerRoutes } from "./routes/centers.js";
import { coachRoutes, meRoutes } from "./routes/coach.js";
import { integrationRoutes, publicIntegrationRoutes } from "./routes/integrations.js";
import { sessionTypeRoutes } from "./routes/session-types.js";
import { studentRoutes } from "./routes/students.js";
import { automationRoutes } from "./routes/automations.js";
import { billingPublicRoutes, billingRoutes } from "./routes/billing.js";
import { onboardingRoutes } from "./routes/onboarding.js";
import { billingStatus } from "./services/billing.js";
import { dbPersona } from "./services/agents.js";
import { instagramPublicRoutes, instagramRoutes } from "./routes/instagram.js";
import { whatsappRoutes, whatsappWebhookRoutes } from "./routes/whatsapp.js";
import type { InboundOptions } from "./services/wa-inbound.js";

const PG_ERRORS: Record<string, [number, string]> = {
  "23P01": [409, "Conflit : ce créneau chevauche un autre cours"],
  "23505": [409, "Cet élément existe déjà"],
  "23503": [400, "Référence invalide (centre, séance ou terrain inconnu)"],
  "23514": [400, "Valeur refusée par les règles de l'application"],
  "42501": [403, "Accès refusé"],
};

/** Fixed-window in-memory rate limit, per IP. Enough for one API instance; move to Redis when scaling out. */
function rateLimit(max: number, windowMs: number): MiddlewareHandler {
  const hits = new Map<string, { count: number; reset: number }>();
  return async (c, next) => {
    const ip = c.req.header("fly-client-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
    const now = Date.now();
    const h = hits.get(ip);
    if (!h || h.reset < now) hits.set(ip, { count: 1, reset: now + windowMs });
    else if (++h.count > max) return c.json({ error: "Trop de requêtes" }, 429);
    return next();
  };
}

export function createApp(deps: Deps, extra: { persona?: InboundOptions["persona"] } = {}) {
  const app = new Hono<AppEnv>();
  const inbound: InboundOptions = { getApp: () => app, persona: extra.persona ?? dbPersona(deps) };
  const origins = deps.env.CORS_ORIGINS.split(",").map((s) => s.trim());

  app.use("*", cors({ origin: origins, allowHeaders: ["authorization", "content-type", "x-coach-id", "x-dev-user-id", "idempotency-key"] }));

  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      return c.json({ error: err.message, details: err.cause ?? undefined }, err.status);
    }
    const code = (err as { code?: string }).code;
    const known = code ? PG_ERRORS[code] : undefined;
    if (known) return c.json({ error: known[1] }, known[0] as 400);
    console.error(err);
    return c.json({ error: "Erreur interne" }, 500);
  });

  app.get("/health", (c) => c.json({ ok: true }));

  app.use("/integrations/*", rateLimit(30, 60_000));
  app.use("/webhooks/*", rateLimit(120, 60_000));
  app.use("/public/*", rateLimit(120, 60_000));
  app.use("/dev/*", rateLimit(60, 60_000));
  app.use("/internal/*", rateLimit(30, 60_000));
  app.use("/v1/ai/chat", rateLimit(30, 60_000));
  app.use("/v1/whatsapp/sandbox/*", rateLimit(30, 60_000));
  app.route("/", publicIntegrationRoutes(deps));
  app.route("/", publicRoutes(deps));
  app.route("/", paymentPublicRoutes(deps));
  app.route("/", whatsappWebhookRoutes(deps, inbound));
  app.route("/", instagramPublicRoutes(deps));
  app.route("/", billingPublicRoutes(deps));

  const v1 = new Hono<AppEnv>();
  v1.use("*", authMiddleware(deps.env));
  v1.route("/", meRoutes(deps));
  v1.route("/", studentSpaceRoutes(deps));

  // Every route below acts for one coach: the user's own space, or one they assist (x-coach-id).
  v1.use("*", async (c, next) => {
    const wanted = c.req.header("x-coach-id");
    const coachId = await asUser(deps.sql, c.get("userId"), async (tx) => {
      const rows = await tx`select id from coaches order by (owner_id = ${c.get("userId")}) desc, created_at`;
      const ids = rows.map((r) => r.id as string);
      return wanted ? ids.find((id) => id === wanted) : ids[0];
    });
    if (!coachId) throw new HTTPException(403, { message: "Aucun espace coach : termine l'inscription" });
    c.set("coachId", coachId);
    return next();
  });
  v1.route("/", billingRoutes(deps));
  v1.route("/", onboardingRoutes(deps));
  // Trial over without a subscription (or unpaid past the grace period): the space stays readable, nothing can change.
  v1.use("*", async (c, next) => {
    if (c.req.method === "GET" || c.req.method === "HEAD" || c.req.method === "OPTIONS") return next();
    if ((await billingStatus(deps, c.get("coachId"))).access === "read_only") {
      throw new HTTPException(402, { message: "Ton essai gratuit est terminé : abonne-toi pour continuer (Menu → Abonnement)." });
    }
    return next();
  });
  v1.route("/", coachRoutes(deps));
  v1.route("/", centerRoutes(deps));
  v1.route("/", sessionTypeRoutes(deps));
  v1.route("/", availabilityRoutes(deps));
  v1.route("/", agendaRoutes(deps));
  v1.route("/", integrationRoutes(deps));
  v1.route("/", studentRoutes(deps));
  v1.route("/", bookingRoutes(deps));
  v1.route("/", dashboardRoutes(deps));
  v1.route("/", aiRoutes(deps, () => app));
  v1.route("/", whatsappRoutes(deps, inbound));
  v1.route("/", instagramRoutes(deps));
  v1.route("/", automationRoutes(deps));

  app.route("/v1", v1);
  return app;
}

export type App = ReturnType<typeof createApp>;
