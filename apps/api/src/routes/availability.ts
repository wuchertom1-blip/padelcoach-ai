import { availabilityExceptionInputSchema, availabilityRuleInputSchema } from "@padelcoach/core";
import { Hono } from "hono";
import { type AppEnv, type Deps, audit, body, notFound, userDb } from "../context.js";

export const RULE_SELECT = `
  id, center_id, weekdays, to_char(start_time, 'HH24:MI') as start_time, to_char(end_time, 'HH24:MI') as end_time,
  valid_from::text as valid_from, valid_until::text as valid_until, interval_weeks, session_type_ids`;

export function availabilityRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();

  r.get("/availability-rules", async (c) =>
    c.json(
      await userDb(deps, c, (tx) => tx`
        select ${tx.unsafe(RULE_SELECT)} from availability_rules
        where coach_id = ${c.get("coachId")} order by created_at`),
    ),
  );

  r.post("/availability-rules", async (c) => {
    const input = await body(c, availabilityRuleInputSchema);
    const row = await userDb(deps, c, async (tx) => {
      const [rule] = await tx`
        insert into availability_rules (coach_id, center_id, weekdays, start_time, end_time, valid_from, valid_until, interval_weeks, session_type_ids)
        values (${c.get("coachId")}, ${input.centerId}, ${input.weekdays}::smallint[], ${input.startTime}, ${input.endTime},
                ${input.validFrom}, ${input.validUntil}, ${input.intervalWeeks}, ${input.sessionTypeIds}::uuid[])
        returning ${tx.unsafe(RULE_SELECT)}`;
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "create", entity: "availability_rule", entityId: rule!.id as string, after: rule });
      return rule;
    });
    return c.json(row, 201);
  });

  r.put("/availability-rules/:id", async (c) => {
    const input = await body(c, availabilityRuleInputSchema);
    const id = c.req.param("id");
    const row = await userDb(deps, c, async (tx) => {
      const [before] = await tx`select ${tx.unsafe(RULE_SELECT)} from availability_rules where id = ${id} and coach_id = ${c.get("coachId")}`;
      if (!before) notFound("Disponibilité");
      const [after] = await tx`
        update availability_rules set center_id = ${input.centerId}, weekdays = ${input.weekdays}::smallint[],
          start_time = ${input.startTime}, end_time = ${input.endTime}, valid_from = ${input.validFrom},
          valid_until = ${input.validUntil}, interval_weeks = ${input.intervalWeeks}, session_type_ids = ${input.sessionTypeIds}::uuid[]
        where id = ${id} returning ${tx.unsafe(RULE_SELECT)}`;
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "update", entity: "availability_rule", entityId: id, before, after });
      return after;
    });
    return c.json(row);
  });

  r.delete("/availability-rules/:id", async (c) => {
    await userDb(deps, c, async (tx) => {
      const [before] = await tx`
        delete from availability_rules where id = ${c.req.param("id")} and coach_id = ${c.get("coachId")}
        returning ${tx.unsafe(RULE_SELECT)}`;
      if (!before) notFound("Disponibilité");
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "delete", entity: "availability_rule", entityId: c.req.param("id"), before });
    });
    return c.body(null, 204);
  });

  r.get("/availability-exceptions", async (c) =>
    c.json(
      await userDb(deps, c, (tx) => tx`
        select id, kind, center_id, starts_at, ends_at, reason from availability_exceptions
        where coach_id = ${c.get("coachId")} and ends_at > now() - interval '90 days' order by starts_at`),
    ),
  );

  r.post("/availability-exceptions", async (c) => {
    const input = await body(c, availabilityExceptionInputSchema);
    const row = await userDb(deps, c, async (tx) => {
      const [ex] = await tx`
        insert into availability_exceptions ${tx({ ...input, coachId: c.get("coachId") } as Record<string, unknown>)}
        returning id, kind, center_id, starts_at, ends_at, reason`;
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "create", entity: "availability_exception", entityId: ex!.id as string, after: ex });
      return ex;
    });
    return c.json(row, 201);
  });

  r.delete("/availability-exceptions/:id", async (c) => {
    await userDb(deps, c, async (tx) => {
      const [before] = await tx`
        delete from availability_exceptions where id = ${c.req.param("id")} and coach_id = ${c.get("coachId")} returning *`;
      if (!before) notFound("Exception");
      await audit(tx, { coachId: c.get("coachId"), userId: c.get("userId"), action: "delete", entity: "availability_exception", entityId: c.req.param("id"), before });
    });
    return c.body(null, 204);
  });

  return r;
}
