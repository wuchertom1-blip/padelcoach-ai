import { sessionTypeInputSchema } from "@padelcoach/core";
import { Hono } from "hono";
import { type AppEnv, type Deps, type Ctx, audit, body, notFound, userDb } from "../context.js";
import type { Tx } from "../db.js";

async function listSessionTypes(tx: Tx, coachId: string, id?: string) {
  return tx`
    select st.id, st.name, st.duration_minutes, st.min_students, st.max_students, st.level, st.description,
           st.color, st.confirm_hours_before, st.archived_at,
           coalesce(json_agg(json_build_object('centerId', sp.center_id, 'priceCents', sp.price_cents))
                    filter (where sp.center_id is not null), '[]') as prices
    from session_types st
    left join session_prices sp on sp.session_type_id = st.id
    where st.coach_id = ${coachId} and st.archived_at is null ${id ? tx`and st.id = ${id}` : tx``}
    group by st.id order by st.created_at, st.name`;
}

async function writePrices(tx: Tx, coachId: string, sessionTypeId: string, prices: { centerId: string; priceCents: number }[]) {
  await tx`delete from session_prices where session_type_id = ${sessionTypeId}`;
  for (const p of prices) {
    await tx`
      insert into session_prices (coach_id, session_type_id, center_id, price_cents)
      values (${coachId}, ${sessionTypeId}, ${p.centerId}, ${p.priceCents})`;
  }
}

export function sessionTypeRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  r.get("/session-types", async (c) => c.json(await userDb(deps, c, (tx) => listSessionTypes(tx, c.get("coachId")))));

  r.post("/session-types", async (c) => {
    const { prices, ...input } = await body(c, sessionTypeInputSchema);
    const row = await userDb(deps, c, async (tx) => {
      const [st] = await tx`
        insert into session_types ${tx({ ...input, coachId: c.get("coachId") } as Record<string, unknown>)} returning id`;
      await writePrices(tx, c.get("coachId"), st!.id as string, prices);
      const [full] = await listSessionTypes(tx, c.get("coachId"), st!.id as string);
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "create", entity: "session_type", entityId: st!.id as string, after: full });
      return full;
    });
    return c.json(row, 201);
  });

  r.put("/session-types/:id", async (c: Ctx) => {
    const { prices, ...input } = await body(c, sessionTypeInputSchema);
    const id = c.req.param("id")!;
    const row = await userDb(deps, c, async (tx) => {
      const [before] = await listSessionTypes(tx, c.get("coachId"), id);
      if (!before) notFound("Type de séance");
      await tx`update session_types set ${tx(input as Record<string, unknown>, ...Object.keys(input))} where id = ${id}`;
      await writePrices(tx, c.get("coachId"), id, prices);
      const [after] = await listSessionTypes(tx, c.get("coachId"), id);
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "update", entity: "session_type", entityId: id, before, after });
      return after;
    });
    return c.json(row);
  });

  r.delete("/session-types/:id", async (c) => {
    await userDb(deps, c, async (tx) => {
      const [row] = await tx`
        update session_types set archived_at = now()
        where id = ${c.req.param("id")} and coach_id = ${c.get("coachId")} and archived_at is null returning id`;
      if (!row) notFound("Type de séance");
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "archive", entity: "session_type", entityId: c.req.param("id") });
    });
    return c.body(null, 204);
  });

  return r;
}
