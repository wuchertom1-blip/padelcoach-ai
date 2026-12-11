import { signStripePayload, StripeBillingProvider } from "@padelcoach/integrations";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accessOf } from "../src/services/billing.js";
import { setupTestApp } from "./helpers.js";

/** Coach subscription (free trial, Stripe Billing sandbox, read-only after the trial) and guided onboarding. */
const t = setupTestApp();
let coach: Awaited<ReturnType<typeof t.createUser>>;

beforeAll(async () => {
  coach = await t.createUser({ coach: true });
});
afterAll(() => t.close());

describe("access rules", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  it("trial, active, grace period after a failed payment, then read-only", () => {
    expect(accessOf({ subscriptionStatus: "trialing", trialEndsAt: "2026-12-20T00:00:00Z", currentPeriodEnd: null }, 7, now)).toBe("full");
    expect(accessOf({ subscriptionStatus: "trialing", trialEndsAt: "2026-12-10T00:00:00Z", currentPeriodEnd: null }, 7, now)).toBe("read_only");
    expect(accessOf({ subscriptionStatus: "active", trialEndsAt: "2026-01-01T00:00:00Z", currentPeriodEnd: null }, 7, now)).toBe("full");
    expect(accessOf({ subscriptionStatus: "past_due", trialEndsAt: "2026-01-01T00:00:00Z", currentPeriodEnd: "2026-12-08T00:00:00Z" }, 7, now)).toBe("full");
    expect(accessOf({ subscriptionStatus: "past_due", trialEndsAt: "2026-01-01T00:00:00Z", currentPeriodEnd: "2026-12-01T00:00:00Z" }, 7, now)).toBe("read_only");
    expect(accessOf({ subscriptionStatus: "canceled", trialEndsAt: "2026-12-20T00:00:00Z", currentPeriodEnd: null }, 7, now)).toBe("read_only");
  });
});

describe("subscription", () => {
  it("a new coach is on a 14-day trial", async () => {
    const b = (await coach.call("GET", "/v1/billing")).body;
    expect(b).toMatchObject({ status: "trialing", access: "full", hasSubscription: false, priceLabel: "29 € / mois" });
    expect(b.trialDaysLeft).toBe(14);
  });

  it("after the trial the space is read-only, and subscribing (sandbox) unlocks it", async () => {
    await t.sql`update coaches set trial_ends_at = now() - interval '1 day' where id = ${coach.coachId}`;
    expect((await coach.call("GET", "/v1/centers")).status).toBe(200);
    const blocked = await coach.call("POST", "/v1/centers", { name: "Club" });
    expect(blocked.status).toBe(402);
    expect(blocked.body.error).toMatch(/essai gratuit est terminé/);

    const co = await coach.call("POST", "/v1/billing/checkout");
    expect(co.status, JSON.stringify(co.body)).toBe(200);
    const path = new URL(co.body.url).pathname;
    expect(await (await t.app.request(path)).text()).toContain("S'abonner");
    const done = await t.app.request(`${path}/subscribe`, { method: "POST" });
    expect(done.status).toBe(303);
    expect(done.headers.get("location")).toMatch(/\/billing\?done=1$/);
    expect((await coach.call("GET", "/v1/billing")).body).toMatchObject({ status: "active", access: "full", hasSubscription: true });
    expect((await coach.call("POST", "/v1/centers", { name: "Club" })).status).toBe(201);
    expect((await coach.call("POST", "/v1/billing/checkout")).status).toBe(409);
    expect((await coach.call("POST", "/v1/billing/portal")).body.url).toMatch(/portal=sandbox/);
  });

  it("the billing columns cannot be changed by the user role", async () => {
    const other = await t.createUser({ coach: true });
    await expect(t.sql.begin(async (tx) => {
      await tx`set local role authenticated`;
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: other.id, role: "authenticated" })}, true)`;
      await tx`update coaches set subscription_status = 'active' where id = ${other.coachId}`;
    })).rejects.toThrow(/permission denied/);
  });
});

describe("Stripe Billing provider", () => {
  it("sends the trial and price, and reads subscription webhooks", async () => {
    let sent = "";
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      sent = String(init?.body);
      return new Response(JSON.stringify({ id: "cs_1", url: "https://checkout.stripe.com/c/1" }));
    }) as unknown as typeof fetch;
    const p = new StripeBillingProvider("sk_test", "price_123", "whsec_test", fetchImpl);
    await p.createSubscriptionCheckout({ coachId: "c1", customerId: null, email: "coach@example.com", trialDays: 5, successUrl: "https://a/s", cancelUrl: "https://a/c" });
    const q = new URLSearchParams(sent);
    expect(q.get("mode")).toBe("subscription");
    expect(q.get("line_items[0][price]")).toBe("price_123");
    expect(q.get("subscription_data[trial_period_days]")).toBe("5");
    expect(q.get("subscription_data[metadata][coachId]")).toBe("c1");
    const body = JSON.stringify({
      type: "customer.subscription.updated",
      data: { object: { id: "sub_1", customer: "cus_1", status: "past_due", cancel_at_period_end: false, metadata: { coachId: "c1" }, items: { data: [{ current_period_end: 1800000000 }] } } },
    });
    const e = p.parseWebhook(body, signStripePayload(body, "whsec_test"));
    expect(e).toMatchObject({ type: "subscription.updated", subscription: { status: "past_due", currentPeriodEnd: 1800000000, coachId: "c1" } });
    expect(() => p.parseWebhook(body, signStripePayload(body, "other"))).toThrow();
  });
});

describe("onboarding", () => {
  it("lists what is left from real data", async () => {
    const fresh = await t.createUser({ coach: true });
    let o = (await fresh.call("GET", "/v1/onboarding")).body;
    expect(o.done).toBe(false);
    expect(o.steps.find((s: any) => s.key === "center").done).toBe(false);
    const club = (await fresh.call("POST", "/v1/centers", { name: "Club", paymentRule: "on_site" })).body.id;
    await fresh.call("POST", "/v1/session-types", { name: "Individuel", durationMinutes: 60, prices: [{ centerId: club, priceCents: 4000 }] });
    o = (await fresh.call("GET", "/v1/onboarding")).body;
    expect(o.steps.filter((s: any) => s.done).map((s: any) => s.key)).toEqual(["center", "sessionType", "payments"]);
    expect(o.bookingUrl).toMatch(/\/c\/coach-/);
    await fresh.call("POST", "/v1/onboarding/dismiss");
    expect((await fresh.call("GET", "/v1/onboarding")).body.dismissed).toBe(true);
  });
});
