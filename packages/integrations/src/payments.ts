import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * PaymentProvider: Stripe Connect now (each coach has an Express account; money goes to the coach,
 * the platform can keep a commission). A fake provider replaces it in tests and local dev.
 */

export interface CheckoutInput {
  connectedAccountId: string;
  amountCents: number;
  platformFeeCents: number;
  description: string;
  customerEmail?: string;
  successUrl: string;
  cancelUrl: string;
  /** Epoch ms. Stripe requires at least 30 minutes ahead. */
  expiresAt: number;
  metadata: Record<string, string>;
}

export type PaymentEvent =
  | { type: "checkout.completed"; checkoutId: string; paymentIntentId: string | null; metadata: Record<string, string> }
  | { type: "checkout.expired"; checkoutId: string; metadata: Record<string, string> }
  | { type: "account.updated"; accountId: string; chargesEnabled: boolean }
  | { type: "ignored"; raw: string };

export interface PaymentProvider {
  readonly id: "stripe" | "fake";
  createConnectedAccount(input: { email: string | null; country: "FR" | "ES" | "BE" | "CH" }): Promise<{ accountId: string }>;
  createOnboardingLink(accountId: string, returnUrl: string, refreshUrl: string): Promise<{ url: string }>;
  getAccount(accountId: string): Promise<{ chargesEnabled: boolean }>;
  createCheckout(input: CheckoutInput): Promise<{ id: string; url: string }>;
  refund(paymentIntentId: string): Promise<void>;
  /** Verifies the signature and normalises the event. Throws on a bad signature. */
  parseWebhook(rawBody: string, signatureHeader: string | null): PaymentEvent;
}

export class StripeProvider implements PaymentProvider {
  readonly id = "stripe" as const;
  constructor(
    private readonly secretKey: string,
    private readonly webhookSecret: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async call<T>(method: string, path: string, params?: Record<string, string>): Promise<T> {
    const res = await this.fetchImpl(`https://api.stripe.com/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.secretKey}`,
        "content-type": "application/x-www-form-urlencoded",
        ...(method === "POST" && params?.["metadata[idempotency]"] ? { "idempotency-key": params["metadata[idempotency]"] } : {}),
      },
      body: params ? new URLSearchParams(params) : undefined,
    });
    const body = (await res.json()) as T & { error?: { message: string } };
    if (!res.ok) throw new Error(`Stripe ${method} ${path} → ${res.status}: ${body.error?.message ?? "error"}`);
    return body;
  }

  async createConnectedAccount(input: { email: string | null; country: "FR" | "ES" | "BE" | "CH" }) {
    const a = await this.call<{ id: string }>("POST", "/accounts", {
      type: "express",
      country: input.country,
      ...(input.email ? { email: input.email } : {}),
      "capabilities[card_payments][requested]": "true",
      "capabilities[transfers][requested]": "true",
      business_type: "individual",
      "business_profile[mcc]": "7997",
    });
    return { accountId: a.id };
  }

  async createOnboardingLink(accountId: string, returnUrl: string, refreshUrl: string) {
    const l = await this.call<{ url: string }>("POST", "/account_links", {
      account: accountId,
      type: "account_onboarding",
      return_url: returnUrl,
      refresh_url: refreshUrl,
    });
    return { url: l.url };
  }

  async getAccount(accountId: string) {
    const a = await this.call<{ charges_enabled: boolean }>("GET", `/accounts/${encodeURIComponent(accountId)}`);
    return { chargesEnabled: a.charges_enabled };
  }

  async createCheckout(input: CheckoutInput) {
    const params: Record<string, string> = {
      mode: "payment",
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      ...(input.customerEmail ? { customer_email: input.customerEmail } : {}),
      expires_at: String(Math.floor(input.expiresAt / 1000)),
      locale: "fr",
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": "eur",
      "line_items[0][price_data][unit_amount]": String(input.amountCents),
      "line_items[0][price_data][product_data][name]": input.description,
      // Destination charge: the coach's Express account receives the funds, minus the platform fee.
      "payment_intent_data[transfer_data][destination]": input.connectedAccountId,
      "payment_intent_data[on_behalf_of]": input.connectedAccountId,
      "payment_intent_data[application_fee_amount]": String(input.platformFeeCents),
    };
    for (const [k, v] of Object.entries(input.metadata)) {
      params[`metadata[${k}]`] = v;
      params[`payment_intent_data[metadata][${k}]`] = v;
    }
    const s = await this.call<{ id: string; url: string }>("POST", "/checkout/sessions", params);
    return { id: s.id, url: s.url };
  }

  async refund(paymentIntentId: string) {
    await this.call("POST", "/refunds", { payment_intent: paymentIntentId, reverse_transfer: "true", refund_application_fee: "true" });
  }

  parseWebhook(rawBody: string, signatureHeader: string | null): PaymentEvent {
    verifyStripeSignature(rawBody, signatureHeader, this.webhookSecret);
    const evt = JSON.parse(rawBody) as { type: string; data: { object: Record<string, unknown> } };
    const o = evt.data.object;
    if (evt.type === "checkout.session.completed" && o.payment_status === "paid") {
      return { type: "checkout.completed", checkoutId: String(o.id), paymentIntentId: (o.payment_intent as string) ?? null, metadata: (o.metadata as Record<string, string>) ?? {} };
    }
    if (evt.type === "checkout.session.expired") {
      return { type: "checkout.expired", checkoutId: String(o.id), metadata: (o.metadata as Record<string, string>) ?? {} };
    }
    if (evt.type === "account.updated") {
      return { type: "account.updated", accountId: String(o.id), chargesEnabled: Boolean(o.charges_enabled) };
    }
    return { type: "ignored", raw: evt.type };
  }
}

/** Stripe-Signature: t=timestamp,v1=hex(HMAC_SHA256(secret, `${t}.${body}`)). Tolerance 5 minutes. */
export function verifyStripeSignature(rawBody: string, header: string | null, secret: string, nowSeconds = Math.floor(Date.now() / 1000)): void {
  if (!header) throw new Error("Missing Stripe-Signature");
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  const t = Number(parts.t);
  const sigs = header
    .split(",")
    .filter((p) => p.startsWith("v1="))
    .map((p) => p.slice(3));
  if (!t || sigs.length === 0) throw new Error("Malformed Stripe-Signature");
  if (Math.abs(nowSeconds - t) > 300) throw new Error("Stripe webhook too old");
  const expected = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest();
  const ok = sigs.some((s) => {
    const given = Buffer.from(s, "hex");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!ok) throw new Error("Bad Stripe signature");
}

export function signStripePayload(rawBody: string, secret: string, t = Math.floor(Date.now() / 1000)): string {
  return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex")}`;
}

/**
 * Sandbox payments. Checkout URLs point to `${checkoutBaseUrl}/:id`, a page served by the API in dev
 * where a "Payer" button completes the payment through the same code path as a real webhook.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly id = "fake" as const;
  readonly checkouts = new Map<string, CheckoutInput & { status: "open" | "paid" | "expired" }>();
  readonly refunds: string[] = [];
  private seq = 0;
  constructor(private readonly checkoutBaseUrl = "http://localhost:8787/dev/checkout") {}

  async createConnectedAccount() {
    return { accountId: `acct_fake_${++this.seq}` };
  }
  async createOnboardingLink(accountId: string, returnUrl: string) {
    // Onboarding is instant in the sandbox.
    return { url: `${returnUrl}${returnUrl.includes("?") ? "&" : "?"}account=${accountId}` };
  }
  async getAccount() {
    return { chargesEnabled: true };
  }
  async createCheckout(input: CheckoutInput) {
    const id = `cs_fake_${++this.seq}_${Date.now()}`;
    this.checkouts.set(id, { ...input, status: "open" });
    return { id, url: `${this.checkoutBaseUrl}/${id}` };
  }
  async refund(paymentIntentId: string) {
    this.refunds.push(paymentIntentId);
  }
  /** The fake "webhook" body is the event itself, already trusted (only reachable in dev/test). */
  parseWebhook(rawBody: string): PaymentEvent {
    return JSON.parse(rawBody) as PaymentEvent;
  }
}
