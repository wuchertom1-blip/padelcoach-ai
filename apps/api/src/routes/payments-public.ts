import { FakePaymentProvider } from "@padelcoach/integrations";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { timingSafeEqual } from "node:crypto";
import type { Deps } from "../context.js";
import { handlePaymentEvent } from "../services/booking.js";
import { runJobs } from "../services/jobs.js";

const esc = (s: string) => s.replace(/[&<>"']/g, (m) => `&#${m.charCodeAt(0)};`);

/** Stripe webhooks, the sandbox checkout page (fake provider only) and the cron entry point. */
export function paymentPublicRoutes(deps: Deps) {
  const r = new Hono();

  r.post("/webhooks/stripe", async (c) => {
    if (deps.payments.id !== "stripe") throw new HTTPException(404, { message: "Not found" });
    const raw = await c.req.text();
    let event;
    try {
      event = deps.payments.parseWebhook(raw, c.req.header("stripe-signature") ?? null);
    } catch {
      throw new HTTPException(400, { message: "Signature invalide" });
    }
    const outcome = await handlePaymentEvent(deps, event);
    return c.json({ received: true, outcome });
  });

  // ---- Sandbox checkout (PAYMENT_PROVIDER=fake): looks like a payment page, never charges anything.
  r.get("/dev/checkout/:id", (c) => {
    const fake = deps.payments;
    if (!(fake instanceof FakePaymentProvider)) throw new HTTPException(404, { message: "Not found" });
    const co = fake.checkouts.get(c.req.param("id"));
    if (!co) throw new HTTPException(404, { message: "Paiement introuvable" });
    const amount = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(co.amountCents / 100);
    const id = esc(c.req.param("id"));
    return c.html(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Paiement test</title><style>
body{font-family:system-ui,sans-serif;background:#0E0E0E;color:#FAFAFA;display:grid;place-items:center;min-height:100vh;margin:0}
.card{background:#171717;padding:28px;border-radius:16px;max-width:380px;width:90%}
.badge{background:#f59e0b;color:#111;border-radius:6px;padding:2px 8px;font-size:12px;font-weight:600}
h1{font-size:28px;margin:16px 0 4px}p{color:#A3A3A3}button{width:100%;padding:14px;border:0;border-radius:10px;font-size:16px;font-weight:600;cursor:pointer;margin-top:10px}
.pay{background:#FAFAFA;color:#0E0E0E}.cancel{background:transparent;color:#A3A3A3;border:1px solid #2E2E2E}
</style></head><body><div class="card"><span class="badge">MODE TEST · aucun débit réel</span>
<h1>${esc(amount)}</h1><p>${esc(co.description)}</p><p>${esc(co.customerEmail ?? "")}</p>
${co.status === "open" ? `<form method="post" action="/dev/checkout/${id}/pay"><button class="pay" type="submit">Payer ${esc(amount)}</button></form>
<form method="get" action="${esc(co.cancelUrl)}"><button class="cancel" type="submit">Annuler</button></form>` : `<p>Ce paiement est ${co.status === "paid" ? "déjà réglé" : "expiré"}.</p>`}
</div></body></html>`);
  });

  r.post("/dev/checkout/:id/pay", async (c) => {
    const fake = deps.payments;
    if (!(fake instanceof FakePaymentProvider)) throw new HTTPException(404, { message: "Not found" });
    const id = c.req.param("id");
    const co = fake.checkouts.get(id);
    if (!co) throw new HTTPException(404, { message: "Paiement introuvable" });
    if (co.status === "open") {
      if (Date.now() > co.expiresAt) {
        co.status = "expired";
        await handlePaymentEvent(deps, { type: "checkout.expired", checkoutId: id, metadata: co.metadata });
        return c.redirect(co.cancelUrl, 303);
      }
      co.status = "paid";
      await handlePaymentEvent(deps, { type: "checkout.completed", checkoutId: id, paymentIntentId: `pi_fake_${id}`, metadata: co.metadata });
    }
    return c.redirect(co.successUrl, 303);
  });

  // ---- Cron: reminders, hold expiry, group confirmations.
  r.post("/internal/jobs/run", async (c) => {
    const secret = deps.env.CRON_SECRET;
    const given = (c.req.header("authorization") ?? "").replace(/^Bearer /, "");
    if (!secret || given.length !== secret.length || !timingSafeEqual(Buffer.from(given), Buffer.from(secret))) {
      throw new HTTPException(401, { message: "Non autorisé" });
    }
    return c.json(await runJobs(deps));
  });

  return r;
}
