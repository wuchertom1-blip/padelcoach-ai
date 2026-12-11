import { centerInputSchema, centerPatchSchema, travelTimeSchema } from "@padelcoach/core";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { type AppEnv, type Deps, audit, body, notFound, userDb } from "../context.js";

const CENTER_COLS = [
  "id", "name", "address", "court_count", "color", "timezone", "booking_platform",
  "contact_email", "contact_phone", "contact_whatsapp", "payment_rule", "archived_at",
  "court_mode", "playtomic_url", "court_alert_hours",
];

export function centerRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  r.get("/centers", async (c) => {
    const includeArchived = c.req.query("archived") === "1";
    return c.json(
      await userDb(deps, c, (tx) => tx`
        select ${tx(CENTER_COLS)} from centers
        where coach_id = ${c.get("coachId")} ${includeArchived ? tx`` : tx`and archived_at is null`}
        order by created_at`),
    );
  });

  r.post("/centers", async (c) => {
    const input = await body(c, centerInputSchema);
    const row = await userDb(deps, c, async (tx) => {
      const [center] = await tx`
        insert into centers ${tx({ ...input, coachId: c.get("coachId") } as Record<string, unknown>)}
        returning ${tx(CENTER_COLS)}`;
      // One court per court_count, named "Terrain 1…n".
      for (let i = 1; i <= input.courtCount; i++) {
        await tx`insert into courts (coach_id, center_id, name) values (${c.get("coachId")}, ${center!.id as string}, ${`Terrain ${i}`})`;
      }
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "create", entity: "center", entityId: center!.id as string, after: center });
      return center;
    });
    return c.json(row, 201);
  });

  r.patch("/centers/:id", async (c) => {
    const input = await body(c, centerPatchSchema);
    const keys = Object.keys(input);
    if (keys.length === 0) throw new HTTPException(400, { message: "Rien à modifier" });
    const row = await userDb(deps, c, async (tx) => {
      const [before] = await tx`select * from centers where id = ${c.req.param("id")} and coach_id = ${c.get("coachId")}`;
      if (!before) notFound("Centre");
      const [after] = await tx`
        update centers set ${tx(input as Record<string, unknown>, ...keys)}
        where id = ${c.req.param("id")} returning ${tx(CENTER_COLS)}`;
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "update", entity: "center", entityId: c.req.param("id"), before, after });
      return after;
    });
    return c.json(row);
  });

  /** Centers with history are archived, not deleted. */
  r.delete("/centers/:id", async (c) => {
    await userDb(deps, c, async (tx) => {
      const [row] = await tx`
        update centers set archived_at = now()
        where id = ${c.req.param("id")} and coach_id = ${c.get("coachId")} and archived_at is null returning id`;
      if (!row) notFound("Centre");
      await tx`delete from availability_rules where center_id = ${c.req.param("id")}`;
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "archive", entity: "center", entityId: c.req.param("id") });
    });
    return c.body(null, 204);
  });

  r.get("/travel-times", async (c) =>
    c.json(
      await userDb(deps, c, (tx) => tx`
        select center_a_id, center_b_id, minutes from center_travel_times where coach_id = ${c.get("coachId")}`),
    ),
  );

  r.put("/travel-times", async (c) => {
    const input = await body(c, z.array(travelTimeSchema).max(200));
    const rows = await userDb(deps, c, async (tx) => {
      for (const t of input) {
        if (t.centerAId === t.centerBId) continue;
        const [a, b] = t.centerAId < t.centerBId ? [t.centerAId, t.centerBId] : [t.centerBId, t.centerAId];
        await tx`
          insert into center_travel_times (coach_id, center_a_id, center_b_id, minutes)
          values (${c.get("coachId")}, ${a}, ${b}, ${t.minutes})
          on conflict (center_a_id, center_b_id) do update set minutes = excluded.minutes`;
      }
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "update", entity: "travel_times", after: input });
      return tx`select center_a_id, center_b_id, minutes from center_travel_times where coach_id = ${c.get("coachId")}`;
    });
    return c.json(rows);
  });

  return r;
}
