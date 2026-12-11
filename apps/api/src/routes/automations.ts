import {
  AGENT_TEMPLATES,
  AGENT_TOOLS,
  AUTOMATION_TEMPLATES,
  PLACEHOLDERS,
  automationInputSchema,
  customAgentInputSchema,
  describeTrigger,
} from "@padelcoach/core";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { type AppEnv, type Ctx, type Deps, audit, body, notFound, userDb } from "../context.js";
import { iso } from "../db.js";
import { approveRun, runAutomations, weeklyRecap } from "../services/automations.js";

const automationOut = (r: Record<string, any>) => ({
  id: r.id,
  name: r.name,
  templateKey: r.templateKey,
  trigger: r.trigger,
  triggerLabel: describeTrigger(r.trigger),
  conditions: r.conditions,
  action: r.action,
  requireApproval: r.requireApproval,
  enabled: r.enabled,
  createdAt: iso(r.createdAt),
});

const agentOut = (r: Record<string, any>) => ({ ...r, createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt) });

/** Tools must fit the channels: student-facing channels only get the student tools. */
function checkAgent(a: { tools: string[]; channels: string[] }) {
  const studentSide = a.channels.some((c) => c !== "app");
  if (studentSide && a.channels.includes("app")) throw new HTTPException(400, { message: "Un agent parle soit à toi (app), soit à tes élèves (WhatsApp, Instagram), pas les deux" });
  const allowed: readonly string[] = studentSide ? AGENT_TOOLS.student : AGENT_TOOLS.app;
  const bad = a.tools.filter((t) => !allowed.includes(t));
  if (bad.length) throw new HTTPException(400, { message: `Outils non autorisés pour ce canal : ${bad.join(", ")}` });
}

export function automationRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  const coachId = (c: Ctx) => c.get("coachId");

  // ---- Automations

  r.get("/automations/templates", (c) =>
    c.json({ automations: AUTOMATION_TEMPLATES.map((t) => ({ ...t, triggerLabel: describeTrigger(t.trigger) })), placeholders: PLACEHOLDERS }),
  );

  r.get("/automations", async (c) => {
    const rows = await userDb(deps, c, (tx) => tx`select * from automations where coach_id = ${coachId(c)} order by created_at`);
    return c.json(rows.map(automationOut));
  });

  r.post("/automations", async (c) => {
    const raw = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    // From a template: {"templateKey": "inactive_30"} (+ optional overrides).
    const tpl = typeof raw.templateKey === "string" ? AUTOMATION_TEMPLATES.find((t) => t.templateKey === raw.templateKey) : undefined;
    if (typeof raw.templateKey === "string" && !tpl && !raw.trigger) throw new HTTPException(400, { message: "Modèle inconnu" });
    const parsed = automationInputSchema.safeParse(tpl ? { ...tpl, ...raw } : raw);
    if (!parsed.success) throw new HTTPException(400, { message: parsed.error.issues.map((i) => `${i.path.join(".")} : ${i.message}`).join(" ; ") });
    const a = parsed.data;
    const [row] = await userDb(deps, c, async (tx) => {
      const rows = await tx`
        insert into automations (coach_id, name, template_key, trigger, conditions, action, require_approval, enabled)
        values (${coachId(c)}, ${a.name}, ${a.templateKey}, ${tx.json(a.trigger as never)}, ${tx.json(a.conditions as never)},
                ${tx.json(a.action as never)}, ${a.requireApproval}, ${a.enabled})
        returning *`;
      await audit(tx, { coachId: coachId(c), userId: c.get("userId"), action: "create", entity: "automation", entityId: rows[0]!.id as string, after: rows[0] });
      return rows;
    });
    return c.json(automationOut(row!), 201);
  });

  r.patch("/automations/:id", async (c) => {
    const s = await body(c, automationInputSchema.partial());
    const [row] = await userDb(deps, c, (tx) => tx`
      update automations set
        name = coalesce(${s.name ?? null}, name),
        trigger = coalesce(${s.trigger ? tx.json(s.trigger as never) : null}, trigger),
        conditions = coalesce(${s.conditions ? tx.json(s.conditions as never) : null}, conditions),
        action = coalesce(${s.action ? tx.json(s.action as never) : null}, action),
        require_approval = coalesce(${s.requireApproval ?? null}, require_approval),
        enabled = coalesce(${s.enabled ?? null}, enabled),
        updated_at = now()
      where id = ${c.req.param("id")} and coach_id = ${coachId(c)} returning *`);
    if (!row) notFound("Automatisation");
    return c.json(automationOut(row));
  });

  r.delete("/automations/:id", async (c) => {
    await userDb(deps, c, (tx) => tx`delete from automations where id = ${c.req.param("id")} and coach_id = ${coachId(c)}`);
    return c.body(null, 204);
  });

  /** Journal: what ran, what waits for approval, what was skipped or failed. */
  r.get("/automation-runs", async (c) => {
    const rows = await userDb(deps, c, (tx) => tx`
      select r.*, a.name as automation_name, s.first_name, s.last_name
      from automation_runs r join automations a on a.id = r.automation_id left join students s on s.id = r.student_id
      where r.coach_id = ${coachId(c)} and r.status <> 'skipped' order by r.created_at desc limit 100`);
    return c.json(
      rows.map((x) => ({
        id: x.id,
        automationId: x.automationId,
        automationName: x.automationName,
        studentName: x.firstName ? `${x.firstName as string} ${x.lastName as string}`.trim() : null,
        status: x.status,
        channel: x.channel,
        preview: x.preview,
        error: x.error,
        createdAt: iso(x.createdAt),
      })),
    );
  });

  r.post("/automation-runs/:id/approve", async (c) => {
    const { text } = await body(c, z.object({ text: z.string().trim().min(1).max(1000).optional() }));
    const run = await approveRun(deps, coachId(c), c.req.param("id"), text);
    return c.json({ id: run.id, status: run.status, channel: run.channel, error: run.error });
  });

  r.post("/automation-runs/:id/cancel", async (c) => {
    const [row] = await userDb(deps, c, (tx) => tx`select id from automation_runs where id = ${c.req.param("id")} and coach_id = ${coachId(c)}`);
    if (!row) notFound("Envoi");
    const [done] = await deps.sql`
      update automation_runs set status = 'cancelled', decided_at = now() where id = ${c.req.param("id")} and status = 'proposed' returning id`;
    if (!done) throw new HTTPException(409, { message: "Déjà traité" });
    return c.json({ ok: true });
  });

  /** Runs this coach's automations now (button "Lancer maintenant", and tests). */
  r.post("/automations/run", async (c) => c.json(await runAutomations(deps, new Date(), coachId(c))));

  r.get("/automations/weekly-recap", async (c) => c.json({ text: await weeklyRecap(deps, coachId(c)) }));

  r.patch("/coach/review-url", async (c) => {
    const { reviewUrl } = await body(c, z.object({ reviewUrl: z.string().url().regex(/^https:\/\//).nullable() }));
    await userDb(deps, c, (tx) => tx`update coaches set review_url = ${reviewUrl} where id = ${coachId(c)}`);
    return c.json({ reviewUrl });
  });

  // ---- Custom agents

  r.get("/agents/templates", (c) => c.json({ agents: AGENT_TEMPLATES, tools: AGENT_TOOLS }));

  r.get("/agents", async (c) => {
    const rows = await userDb(deps, c, (tx) => tx`select * from custom_agents where coach_id = ${coachId(c)} order by created_at`);
    return c.json(rows.map(agentOut));
  });

  r.post("/agents", async (c) => {
    const raw = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const tpl = typeof raw.templateKey === "string" ? AGENT_TEMPLATES.find((t) => t.templateKey === raw.templateKey) : undefined;
    const parsed = customAgentInputSchema.safeParse(tpl ? { ...tpl, ...raw } : raw);
    if (!parsed.success) throw new HTTPException(400, { message: parsed.error.issues.map((i) => `${i.path.join(".")} : ${i.message}`).join(" ; ") });
    const a = parsed.data;
    checkAgent(a);
    const row = await userDb(deps, c, async (tx) => {
      // One student-facing agent per channel: enabling a new one disables the previous.
      if (a.enabled) {
        for (const ch of a.channels.filter((x) => x !== "app")) {
          await tx`update custom_agents set enabled = false where coach_id = ${coachId(c)} and ${ch} = any(channels)`;
        }
      }
      const [r0] = await tx`
        insert into custom_agents (coach_id, name, template_key, address, emojis, instructions, tools, channels, enabled)
        values (${coachId(c)}, ${a.name}, ${a.templateKey}, ${a.address}, ${a.emojis}, ${a.instructions}, ${a.tools}, ${a.channels}, ${a.enabled})
        returning *`;
      await audit(tx, { coachId: coachId(c), userId: c.get("userId"), action: "create", entity: "custom_agent", entityId: r0!.id as string, after: r0 });
      return r0!;
    });
    return c.json(agentOut(row), 201);
  });

  r.patch("/agents/:id", async (c) => {
    const s = await body(c, customAgentInputSchema.partial());
    const row = await userDb(deps, c, async (tx) => {
      const [before] = await tx`select * from custom_agents where id = ${c.req.param("id")} and coach_id = ${coachId(c)}`;
      if (!before) notFound("Agent");
      const next = { tools: s.tools ?? (before.tools as string[]), channels: s.channels ?? (before.channels as string[]) };
      checkAgent(next);
      if (s.enabled ?? before.enabled) {
        for (const ch of next.channels.filter((x) => x !== "app")) {
          await tx`update custom_agents set enabled = false where coach_id = ${coachId(c)} and id <> ${before.id as string} and ${ch} = any(channels)`;
        }
      }
      const [after] = await tx`
        update custom_agents set name = ${s.name ?? (before.name as string)}, address = ${s.address ?? (before.address as string)},
          emojis = ${s.emojis ?? (before.emojis as boolean)}, instructions = ${s.instructions ?? (before.instructions as string)},
          tools = ${next.tools}, channels = ${next.channels}, enabled = ${s.enabled ?? (before.enabled as boolean)}, updated_at = now()
        where id = ${before.id as string} returning *`;
      return after!;
    });
    return c.json(agentOut(row));
  });

  r.delete("/agents/:id", async (c) => {
    await userDb(deps, c, (tx) => tx`delete from custom_agents where id = ${c.req.param("id")} and coach_id = ${coachId(c)}`);
    return c.body(null, 204);
  });

  return r;
}
