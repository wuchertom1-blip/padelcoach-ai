import { verifyStripeSignature } from "./payments.js";

/**
 * BillingProvider: the coach's own subscription to PadelCoach AI (Stripe Billing, on the platform
 * account — not Stripe Connect). Free trial without a card, then a monthly price.
 * A fake provider replaces it in tests and local dev (sandbox checkout page served by the API).
 */

export type SubscriptionStatus = "trialing" | "active" | "past_due" | "canceled" | "incomplete" | "unpaid" | "paused";

export interface SubscriptionState {
  customerId: string;
  subscriptionId: string;
  status: SubscriptionStatus;
  currentPeriodEnd: number | null;
  trialEnd: number | null;
  cancelAtPeriodEnd: boolean;
  coachId: string | null;
}

export type BillingEvent =
  | { type: "subscription.updated"; subscription: SubscriptionState }
  | { type: "ignored"; raw: string };

export interface BillingProvider {
  readonly id: "stripe" | "fake";
  /** Hosted subscription checkout (card collected by Stripe). */
  createSubscriptionCheckout(input: {
    coachId: string;
    customerId: string | null;
    email: string | null;
    trialDays: number;
    successUrl: string;
    cancelUrl: string;
  }): Promise<{ id: string; url: string }>;
  /** Stripe customer portal: card, invoices, cancellation. */
  createPortal(customerId: string, returnUrl: string): Promise<{ url: string }>;
  parseWebhook(rawBody: string, signatureHeader: string | null): BillingEvent;
}

const toState = (o: Record<string, any>): SubscriptionState => ({
  customerId: String(o.customer),
  subscriptionId: String(o.id),
  status: o.status as SubscriptionStatus,
  // Stripe moved current_period_end onto subscription items (API 2025-03-31.basil): read both.
  currentPeriodEnd: (o.current_period_end ?? o.items?.data?.[0]?.current_period_end ?? null) as number | null,
  trialEnd: (o.trial_end ?? null) as number | null,
  cancelAtPeriodEnd: Boolean(o.cancel_at_period_end),
  coachId: (o.metadata?.coachId as string | undefined) ?? null,
});

export class StripeBillingProvider implements BillingProvider {
  readonly id = "stripe" as const;
  constructor(
    private readonly secretKey: string,
    private readonly priceId: string,
    private readonly webhookSecret: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async call<T>(path: string, params: Record<string, string>): Promise<T> {
    const res = await this.fetchImpl(`https://api.stripe.com/v1${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.secretKey}`, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params),
    });
    const body = (await res.json()) as T & { error?: { message: string } };
    if (!res.ok) throw new Error(`Stripe ${path} → ${res.status}: ${body.error?.message ?? "error"}`);
    return body;
  }

  async createSubscriptionCheckout(input: Parameters<BillingProvider["createSubscriptionCheckout"]>[0]) {
    const params: Record<string, string> = {
      mode: "subscription",
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      locale: "fr",
      client_reference_id: input.coachId,
      "line_items[0][price]": this.priceId,
      "line_items[0][quantity]": "1",
      "subscription_data[metadata][coachId]": input.coachId,
      "metadata[coachId]": input.coachId,
      allow_promotion_codes: "true",
      billing_address_collection: "auto",
      "automatic_tax[enabled]": "true",
    };
    if (input.trialDays > 0) {
      params["subscription_data[trial_period_days]"] = String(input.trialDays);
      // A trial without a card: the subscription pauses at the end of the trial if no card was added.
      params.payment_method_collection = "if_required";
      params["subscription_data[trial_settings][end_behavior][missing_payment_method]"] = "pause";
    }
    if (input.customerId) params.customer = input.customerId;
    else if (input.email) params.customer_email = input.email;
    const s = await this.call<{ id: string; url: string }>("/checkout/sessions", params);
    return { id: s.id, url: s.url };
  }

  async createPortal(customerId: string, returnUrl: string) {
    const p = await this.call<{ url: string }>("/billing_portal/sessions", { customer: customerId, return_url: returnUrl, locale: "fr" });
    return { url: p.url };
  }

  parseWebhook(rawBody: string, signatureHeader: string | null): BillingEvent {
    verifyStripeSignature(rawBody, signatureHeader, this.webhookSecret);
    const evt = JSON.parse(rawBody) as { type: string; data: { object: Record<string, any> } };
    if (evt.type.startsWith("customer.subscription.")) return { type: "subscription.updated", subscription: toState(evt.data.object) };
    return { type: "ignored", raw: evt.type };
  }
}

/** Sandbox: the checkout page "subscribes" at once; events are produced by `complete()`. */
export class FakeBillingProvider implements BillingProvider {
  readonly id = "fake" as const;
  readonly sessions = new Map<string, { coachId: string; customerId: string; trialDays: number; successUrl: string; cancelUrl: string; status: "open" | "complete" }>();
  private seq = 0;
  constructor(private readonly checkoutBaseUrl = "http://localhost:8787/dev/billing") {}

  async createSubscriptionCheckout(input: Parameters<BillingProvider["createSubscriptionCheckout"]>[0]) {
    const id = `cs_sub_fake_${++this.seq}_${Date.now().toString(36)}`;
    this.sessions.set(id, {
      coachId: input.coachId,
      customerId: input.customerId ?? `cus_fake_${input.coachId.slice(0, 8)}`,
      trialDays: input.trialDays,
      successUrl: input.successUrl,
      cancelUrl: input.cancelUrl,
      status: "open",
    });
    return { id, url: `${this.checkoutBaseUrl}/${id}` };
  }

  async createPortal(_customerId: string, returnUrl: string) {
    return { url: `${returnUrl}${returnUrl.includes("?") ? "&" : "?"}portal=sandbox` };
  }

  /** What the webhook would say once the coach subscribed. */
  complete(id: string, now = Date.now()): SubscriptionState {
    const s = this.sessions.get(id);
    if (!s) throw new Error("Session inconnue");
    s.status = "complete";
    const trialEnd = s.trialDays > 0 ? Math.floor(now / 1000) + s.trialDays * 86400 : null;
    return {
      customerId: s.customerId,
      subscriptionId: `sub_fake_${s.coachId.slice(0, 8)}`,
      status: trialEnd ? "trialing" : "active",
      currentPeriodEnd: Math.floor(now / 1000) + 30 * 86400,
      trialEnd,
      cancelAtPeriodEnd: false,
      coachId: s.coachId,
    };
  }

  parseWebhook(): BillingEvent {
    throw new Error("Le bac à sable n'a pas de webhook");
  }
}
