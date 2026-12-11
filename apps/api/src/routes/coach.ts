import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { type AppEnv, type Deps, audit, body, userDb } from "../context.js";

const createCoachSchema = z.object({
  displayName: z.string().min(1).max(120),
  slug: z.string().regex(/^[a-z0-9-]{3,40}$/, "3 à 40 caractères : lettres minuscules, chiffres, tirets"),
  timezone: z.string().default("Europe/Paris"),
});

const patchCoachSchema = z.object({
  displayName: z.string().min(1).max(120).optional(),
  timezone: z.string().optional(),
  defaultTravelMinutes: z.number().int().min(0).max(240).optional(),
  minNoticeMinutes: z.number().int().min(0).max(10080).optional(),
  vatStatus: z.enum(["franchise", "vat"]).optional(),
  vatRateBp: z.number().int().min(0).max(10000).nullable().optional(),
  siret: z.string().max(20).nullable().optional(),
  cancelFreeHours: z.number().int().min(0).max(168).optional(),
  bookingHoldMinutes: z.number().int().min(30).max(1440).optional(),
  bookingHorizonDays: z.number().int().min(1).max(180).optional(),
  remindersEnabled: z.boolean().optional(),
});

/** Routes that do not need an existing coach (onboarding). */
export function meRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  r.get("/me", async (c) =>
    c.json(
      await userDb(deps, c, async (tx) => {
        const [profile] = await tx`select id, full_name, phone, locale from profiles where id = ${c.get("userId")}`;
        const coaches = await tx`
          select id, display_name, slug, timezone, default_travel_minutes, min_notice_minutes, vat_status, vat_rate_bp, siret,
                 cancel_free_hours, booking_hold_minutes, booking_horizon_days, reminders_enabled, stripe_charges_enabled,
                 (owner_id = ${c.get("userId")}) as is_owner
          from coaches order by (owner_id = ${c.get("userId")}) desc, created_at`;
        return { userId: c.get("userId"), profile: profile ?? null, coaches };
      }),
    ),
  );

  r.post("/coach", async (c) => {
    const input = await body(c, createCoachSchema);
    const coach = await userDb(deps, c, async (tx) => {
      const [existing] = await tx`select id from coaches where owner_id = ${c.get("userId")}`;
      if (existing) throw new HTTPException(409, { message: "Tu as déjà un espace coach" });
      const [row] = await tx`
        insert into coaches (owner_id, display_name, slug, timezone)
        values (${c.get("userId")}, ${input.displayName}, ${input.slug}, ${input.timezone})
        returning id, display_name, slug, timezone, default_travel_minutes, min_notice_minutes, vat_status`;
      await audit(tx, { coachId: row!.id as string, userId: c.get("userId"), action: "create", entity: "coach", entityId: row!.id as string, after: row });
      return row;
    });
    return c.json(coach, 201);
  });

  return r;
}

export function coachRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  r.patch("/coach", async (c) => {
    const input = await body(c, patchCoachSchema);
    const keys = Object.keys(input) as (keyof typeof input)[];
    if (keys.length === 0) throw new HTTPException(400, { message: "Rien à modifier" });
    const row = await userDb(deps, c, async (tx) => {
      const [before] = await tx`select * from coaches where id = ${c.get("coachId")}`;
      const [after] = await tx`update coaches set ${tx(input as Record<string, unknown>, ...keys)} where id = ${c.get("coachId")} returning *`;
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "update", entity: "coach", entityId: c.get("coachId"), before, after });
      return after;
    });
    return c.json(row);
  });

  r.get("/audit-logs", async (c) =>
    c.json(
      await userDb(deps, c, (tx) => tx`
        select id, actor_kind, action, entity, entity_id, created_at from audit_logs
        where coach_id = ${c.get("coachId")} order by created_at desc limit 100`),
    ),
  );
  return r;
}
