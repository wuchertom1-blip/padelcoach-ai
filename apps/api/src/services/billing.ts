import type { SubscriptionState } from "@padelcoach/integrations";
import type { Deps } from "../context.js";

/**
 * The coach's access: free trial from sign-up (no card), then an active subscription.
 * past_due keeps full access for BILLING_GRACE_DAYS; after that (or when the trial is over
 * without a subscription) the space becomes read-only until the coach subscribes.
 */

export type Access = "full" | "read_only";

export interface BillingStatus {
  status: string;
  trialEndsAt: string;
  trialDaysLeft: number;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  hasSubscription: boolean;
  access: Access;
  priceLabel: string;
}

const DAY = 86_400_000;

export function accessOf(
  c: { subscriptionStatus: string; trialEndsAt: Date | string; currentPeriodEnd: Date | string | null },
  graceDays: number,
  now = Date.now(),
): Access {
  if (c.subscriptionStatus === "active") return "full";
  if (c.subscriptionStatus === "trialing") return new Date(c.trialEndsAt).getTime() > now ? "full" : "read_only";
  if (c.subscriptionStatus === "past_due" && c.currentPeriodEnd) return new Date(c.currentPeriodEnd).getTime() + graceDays * DAY > now ? "full" : "read_only";
  return "read_only";
}

export async function billingStatus(deps: Deps, coachId: string, now = Date.now()): Promise<BillingStatus> {
  const [c] = await deps.sql`
    select subscription_status, trial_ends_at, current_period_end, cancel_at_period_end, billing_subscription_id
    from coaches where id = ${coachId}`;
  const trialEnds = new Date(c!.trialEndsAt as Date);
  return {
    status: c!.subscriptionStatus as string,
    trialEndsAt: trialEnds.toISOString(),
    trialDaysLeft: Math.max(0, Math.ceil((trialEnds.getTime() - now) / DAY)),
    currentPeriodEnd: c!.currentPeriodEnd ? new Date(c!.currentPeriodEnd as Date).toISOString() : null,
    cancelAtPeriodEnd: c!.cancelAtPeriodEnd as boolean,
    hasSubscription: Boolean(c!.billingSubscriptionId),
    access: accessOf(c as never, deps.env.BILLING_GRACE_DAYS, now),
    priceLabel: deps.env.PLAN_PRICE_LABEL,
  };
}

/** Webhook (or sandbox) → coach row. Matched by subscription id, then customer, then metadata. */
export async function applySubscription(deps: Deps, s: SubscriptionState): Promise<boolean> {
  const periodEnd = s.currentPeriodEnd ? new Date(s.currentPeriodEnd * 1000).toISOString() : null;
  const trialEnd = s.trialEnd ? new Date(s.trialEnd * 1000).toISOString() : null;
  const rows = await deps.sql`
    update coaches set
      subscription_status = ${s.status},
      billing_customer_id = ${s.customerId},
      billing_subscription_id = ${s.subscriptionId},
      current_period_end = ${periodEnd},
      cancel_at_period_end = ${s.cancelAtPeriodEnd},
      trial_ends_at = coalesce(${trialEnd}::timestamptz, trial_ends_at)
    where billing_subscription_id = ${s.subscriptionId}
       or (billing_subscription_id is null and (billing_customer_id = ${s.customerId} or id = ${s.coachId ?? "00000000-0000-0000-0000-000000000000"}))
    returning id`;
  return rows.length > 0;
}
