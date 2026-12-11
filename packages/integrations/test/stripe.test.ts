import { describe, expect, it } from "vitest";
import { StripeProvider, signStripePayload, verifyStripeSignature } from "../src/index.js";

const secret = "whsec_test";

describe("Stripe webhook signature", () => {
  const body = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: "cs_1", payment_status: "paid", payment_intent: "pi_1", metadata: { bookingId: "b1" } } } });

  it("accepts a valid signature and normalises the event", () => {
    const s = new StripeProvider("sk_test", secret);
    expect(s.parseWebhook(body, signStripePayload(body, secret))).toEqual({
      type: "checkout.completed",
      checkoutId: "cs_1",
      paymentIntentId: "pi_1",
      metadata: { bookingId: "b1" },
    });
  });

  it("rejects a tampered body, a wrong secret and an old timestamp", () => {
    const sig = signStripePayload(body, secret);
    expect(() => verifyStripeSignature(body.replace("b1", "b2"), sig, secret)).toThrow(/signature/);
    expect(() => verifyStripeSignature(body, signStripePayload(body, "other"), secret)).toThrow(/signature/);
    const old = signStripePayload(body, secret, Math.floor(Date.now() / 1000) - 3600);
    expect(() => verifyStripeSignature(body, old, secret)).toThrow(/too old/);
    expect(() => verifyStripeSignature(body, null, secret)).toThrow();
  });
});

describe("Stripe checkout", () => {
  it("creates a destination charge with the platform fee and metadata", async () => {
    let sent = new URLSearchParams();
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      sent = new URLSearchParams(String(init.body));
      return new Response(JSON.stringify({ id: "cs_1", url: "https://checkout.stripe.com/c/cs_1" }), { status: 200 });
    }) as unknown as typeof fetch;
    const s = new StripeProvider("sk_test", secret, fetchImpl);
    const r = await s.createCheckout({
      connectedAccountId: "acct_1",
      amountCents: 4500,
      platformFeeCents: 113,
      description: "Cours individuel 1h",
      customerEmail: "lea@mail.fr",
      successUrl: "https://app/ok",
      cancelUrl: "https://app/ko",
      expiresAt: Date.parse("2027-01-05T18:00:00Z"),
      metadata: { bookingId: "b1" },
    });
    expect(r.url).toContain("checkout.stripe.com");
    expect(sent.get("payment_intent_data[transfer_data][destination]")).toBe("acct_1");
    expect(sent.get("payment_intent_data[application_fee_amount]")).toBe("113");
    expect(sent.get("line_items[0][price_data][unit_amount]")).toBe("4500");
    expect(sent.get("metadata[bookingId]")).toBe("b1");
    expect(sent.get("expires_at")).toBe(String(Date.parse("2027-01-05T18:00:00Z") / 1000));
  });
});
