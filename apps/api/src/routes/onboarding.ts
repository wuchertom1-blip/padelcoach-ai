import { Hono } from "hono";
import { type AppEnv, type Deps, userDb } from "../context.js";

/**
 * Guided onboarding: what is left to set up, computed from the coach's real data
 * (nothing to tick by hand). Optional steps never block "done".
 */
export function onboardingRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  r.get("/onboarding", async (c) => {
    const coachId = c.get("coachId");
    const [x] = await userDb(deps, c, (tx) => tx`
      select co.slug, co.onboarding_dismissed_at, co.stripe_charges_enabled,
        exists (select 1 from centers where coach_id = co.id and archived_at is null) as center,
        exists (select 1 from session_types where coach_id = co.id) as session_type,
        exists (select 1 from availability_rules where coach_id = co.id) as availability,
        exists (select 1 from bookings where coach_id = co.id) as first_booking,
        not exists (select 1 from centers where coach_id = co.id and archived_at is null and payment_rule <> 'on_site') as on_site_only,
        exists (select 1 from integrations where coach_id = co.id and provider = 'whatsapp' and status = 'connected') as whatsapp,
        exists (select 1 from integrations where coach_id = co.id and provider = 'google' and status = 'connected') as calendar
      from coaches co where co.id = ${coachId}`);
    const steps = [
      { key: "center", done: x!.center as boolean, href: "/centers/new", optional: false },
      { key: "sessionType", done: x!.sessionType as boolean, href: "/session-types/new", optional: false },
      { key: "availability", done: x!.availability as boolean, href: "/availability", optional: false },
      { key: "payments", done: Boolean(x!.stripeChargesEnabled) || Boolean(x!.onSiteOnly), href: "/payments", optional: false },
      { key: "shareLink", done: x!.firstBooking as boolean, href: "/settings", optional: false },
      { key: "calendar", done: x!.calendar as boolean, href: "/settings", optional: true },
      { key: "whatsapp", done: x!.whatsapp as boolean, href: "/whatsapp", optional: true },
    ];
    const required = steps.filter((s) => !s.optional);
    return c.json({
      steps,
      bookingUrl: `${deps.env.APP_PUBLIC_URL}/c/${x!.slug as string}`,
      progress: required.filter((s) => s.done).length / required.length,
      done: required.every((s) => s.done),
      dismissed: Boolean(x!.onboardingDismissedAt),
    });
  });

  r.post("/onboarding/dismiss", async (c) => {
    await userDb(deps, c, (tx) => tx`update coaches set onboarding_dismissed_at = now() where id = ${c.get("coachId")}`);
    return c.json({ ok: true });
  });

  return r;
}
