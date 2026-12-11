import { FakeBillingProvider } from "@padelcoach/integrations";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { type AppEnv, type Deps } from "../context.js";
import { coachEmail } from "../services/booking.js";
import { applySubscription, billingStatus } from "../services/billing.js";

const esc = (s: string) => s.replace(/[&<>"']/g, (m) => `&#${m.charCodeAt(0)};`);

export function billingRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  r.get("/billing", async (c) => c.json(await billingStatus(deps, c.get("coachId"))));

  /** Stripe Checkout for the subscription. The remaining free-trial days carry over. */
  r.post("/billing/checkout", async (c) => {
    const coachId = c.get("coachId");
    const [coach] = await deps.sql`select owner_id, billing_customer_id from coaches where id = ${coachId}`;
    if (coach!.ownerId !== c.get("userId")) throw new HTTPException(403, { message: "Seul le coach peut gérer l'abonnement" });
    const st = await billingStatus(deps, coachId);
    if (st.status === "active" || (st.hasSubscription && st.status === "trialing")) throw new HTTPException(409, { message: "Tu es déjà abonné" });
    const back = `${deps.env.APP_PUBLIC_URL}/billing`;
    const s = await deps.billing.createSubscriptionCheckout({
      coachId,
      customerId: (coach!.billingCustomerId as string | null) ?? null,
      email: await coachEmail(deps, coachId),
      trialDays: st.status === "trialing" ? st.trialDaysLeft : 0,
      successUrl: `${back}?done=1`,
      cancelUrl: back,
    });
    return c.json({ url: s.url });
  });

  r.post("/billing/portal", async (c) => {
    const [coach] = await deps.sql`select owner_id, billing_customer_id from coaches where id = ${c.get("coachId")}`;
    if (coach!.ownerId !== c.get("userId")) throw new HTTPException(403, { message: "Seul le coach peut gérer l'abonnement" });
    if (!coach!.billingCustomerId) throw new HTTPException(400, { message: "Pas encore d'abonnement" });
    return c.json(await deps.billing.createPortal(coach!.billingCustomerId as string, `${deps.env.APP_PUBLIC_URL}/billing`));
  });

  return r;
}

/** Stripe Billing webhook, and the sandbox subscription page (BILLING_PROVIDER=fake). */
export function billingPublicRoutes(deps: Deps) {
  const r = new Hono();

  r.post("/webhooks/stripe-billing", async (c) => {
    if (deps.billing.id !== "stripe") throw new HTTPException(404, { message: "Not found" });
    let event;
    try {
      event = deps.billing.parseWebhook(await c.req.text(), c.req.header("stripe-signature") ?? null);
    } catch {
      throw new HTTPException(400, { message: "Signature invalide" });
    }
    if (event.type === "subscription.updated") await applySubscription(deps, event.subscription);
    return c.json({ received: true });
  });

  r.get("/dev/billing/:id", (c) => {
    const fake = deps.billing;
    if (!(fake instanceof FakeBillingProvider)) throw new HTTPException(404, { message: "Not found" });
    const s = fake.sessions.get(c.req.param("id"));
    if (!s) throw new HTTPException(404, { message: "Session introuvable" });
    const id = esc(c.req.param("id"));
    return c.html(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Abonnement test</title><style>
body{font-family:system-ui,sans-serif;background:#0F1712;color:#F2EBDD;display:grid;place-items:center;min-height:100vh;margin:0}
.card{background:#16211A;padding:28px;border-radius:16px;max-width:380px;width:90%}.badge{background:#f59e0b;color:#111;border-radius:6px;padding:2px 8px;font-size:12px;font-weight:600}
h1{font-size:26px;margin:16px 0 4px}p{color:#A9B2A3}button{width:100%;padding:14px;border:0;border-radius:10px;font-size:16px;font-weight:600;cursor:pointer;margin-top:10px;background:#E07A4A;color:#1F0C04}
a{color:#94a3b8;display:block;text-align:center;margin-top:12px}
</style></head><body><div class="card"><span class="badge">MODE TEST · aucun débit réel</span>
<h1>PadelCoach AI</h1><p>${esc(deps.env.PLAN_PRICE_LABEL)}${s.trialDays ? ` · ${s.trialDays} jours d'essai restants` : ""}</p>
${s.status === "open" ? `<form method="post" action="/dev/billing/${id}/subscribe"><button type="submit" id="subscribe">S'abonner</button></form><a href="${esc(s.cancelUrl)}">Annuler</a>` : "<p>Déjà abonné.</p>"}
</div></body></html>`);
  });

  r.post("/dev/billing/:id/subscribe", async (c) => {
    const fake = deps.billing;
    if (!(fake instanceof FakeBillingProvider)) throw new HTTPException(404, { message: "Not found" });
    const s = fake.sessions.get(c.req.param("id"));
    if (!s) throw new HTTPException(404, { message: "Session introuvable" });
    if (s.status === "open") await applySubscription(deps, fake.complete(c.req.param("id")));
    return c.redirect(s.successUrl, 303);
  });

  return r;
}
