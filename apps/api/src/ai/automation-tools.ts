import { AUTOMATION_TEMPLATES, actionSchema, conditionSchema, describeTrigger, triggerSchema } from "@padelcoach/core";
import { z } from "zod";
import { type ReadTool, type Tool, ToolError, type WriteTool, norm } from "./context.js";

/** Automation agent: the coach edits their trigger → condition → action rules by chatting. */

const read = <S extends z.ZodType>(t: Omit<ReadTool<S>, "kind">): ReadTool => ({ kind: "read", ...t }) as unknown as ReadTool;
const write = <S extends z.ZodType>(t: Omit<WriteTool<S>, "kind">): WriteTool => ({ kind: "write", ...t }) as unknown as WriteTool;

interface AutomationDto {
  id: string;
  name: string;
  triggerLabel: string;
  enabled: boolean;
  requireApproval: boolean;
  action: { type: string; text?: string };
}

const listAutomations = read({
  name: "list_automations",
  agent: "automation",
  description: "Liste les automatisations du coach (déclencheur, action, active ou non) et les modèles disponibles.",
  schema: z.object({}),
  async run(ctx) {
    const rows = await ctx.api<AutomationDto[]>("GET", "/v1/automations");
    return {
      data: {
        automations: rows.map((a) => ({ id: a.id, name: a.name, when: a.triggerLabel, enabled: a.enabled, approval: a.requireApproval, message: a.action.text ?? null })),
        templates: AUTOMATION_TEMPLATES.map((t) => ({ key: t.templateKey, name: t.name, description: t.description })),
      },
    };
  },
});

const createAutomation = write({
  name: "create_automation",
  agent: "automation",
  sensitive: false,
  description:
    "Crée une automatisation : à partir d'un modèle (templateKey) avec d'éventuels ajustements, ou entièrement (trigger, conditions, action). Les messages aux élèves peuvent utiliser {prenom}, {coach}, {seance}, {date}, {lien_reservation}, {lien_compte_rendu}, {lien_avis}.",
  schema: z.object({
    templateKey: z.enum(AUTOMATION_TEMPLATES.map((t) => t.templateKey) as [string, ...string[]]).nullable().optional(),
    name: z.string().max(80).nullable().optional(),
    trigger: triggerSchema.nullable().optional(),
    conditions: z.array(conditionSchema).max(5).nullable().optional(),
    action: actionSchema.nullable().optional(),
    requireApproval: z.boolean().nullable().optional(),
  }),
  async prepare(_ctx, input) {
    const tpl = input.templateKey ? AUTOMATION_TEMPLATES.find((t) => t.templateKey === input.templateKey) : undefined;
    const trigger = input.trigger ?? tpl?.trigger;
    const action = input.action ?? tpl?.action;
    if (!trigger || !action) throw new ToolError("Il faut un modèle, ou un déclencheur et une action.");
    const spec = {
      templateKey: tpl?.templateKey ?? null,
      name: input.name ?? tpl?.name ?? "Automatisation",
      trigger,
      conditions: input.conditions ?? tpl?.conditions ?? [],
      action,
      requireApproval: input.requireApproval ?? tpl?.requireApproval ?? false,
    };
    const what =
      action.type === "message_student" ? `message à l'élève : « ${action.text} »` : action.type === "weekly_recap" ? "récap de la semaine par email" : `email pour toi : « ${action.text} »`;
    return {
      summary: `Créer l'automatisation « ${spec.name} »`,
      details: [
        { label: "Quand", value: describeTrigger(trigger) },
        { label: "Action", value: what },
        { label: "Validation", value: spec.requireApproval ? "chaque envoi t'est proposé" : "automatique" },
      ],
      plan: spec,
    };
  },
  async execute(ctx, plan) {
    const a = await ctx.api<{ id: string }>("POST", "/v1/automations", plan);
    return { result: { automationId: a.id }, undo: { automationId: a.id } };
  },
  async undo(ctx, undo) {
    await ctx.api("DELETE", `/v1/automations/${undo.automationId}`);
  },
});

const setAutomationEnabled = write({
  name: "set_automation_enabled",
  agent: "automation",
  sensitive: false,
  description: "Met en pause ou réactive une automatisation (par son nom).",
  schema: z.object({ name: z.string().min(1).max(80), enabled: z.boolean() }),
  async prepare(ctx, input) {
    const rows = await ctx.api<AutomationDto[]>("GET", "/v1/automations");
    const q = norm(input.name);
    const hits = rows.filter((a) => norm(a.name).includes(q));
    if (hits.length !== 1) throw new ToolError(hits.length ? `Plusieurs automatisations : ${hits.map((a) => a.name).join(", ")}` : `Aucune automatisation « ${input.name} »`);
    const a = hits[0]!;
    return {
      summary: `${input.enabled ? "Réactiver" : "Mettre en pause"} « ${a.name} »`,
      details: [{ label: "Quand", value: a.triggerLabel }],
      plan: { id: a.id, enabled: input.enabled, previous: a.enabled },
    };
  },
  async execute(ctx, plan) {
    await ctx.api("PATCH", `/v1/automations/${plan.id}`, { enabled: plan.enabled });
    return { result: {}, undo: { id: plan.id, enabled: plan.previous } };
  },
  async undo(ctx, undo) {
    await ctx.api("PATCH", `/v1/automations/${undo.id}`, { enabled: undo.enabled });
  },
});

export const AUTOMATION_TOOLS: Tool[] = [listAutomations, createAutomation, setAutomationEnabled];
