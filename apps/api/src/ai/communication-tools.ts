import { z } from "zod";
import { type ReadTool, type Tool, ToolError, type WriteTool, norm } from "./context.js";

/**
 * Communication agent: free-slots announcements on WhatsApp groups and Instagram.
 * Everything goes through the API endpoints (same rights and checks as the coach in the app).
 */

const hhmm = z.string().regex(/^\d{2}:\d{2}$/, "Format HH:MM");
const DAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const hm = (t: string) => t.replace(/^0?(\d+):(\d{2})$/, (_, h: string, m: string) => `${h}h${m === "00" ? "" : m}`);

const read = <S extends z.ZodType>(t: Omit<ReadTool<S>, "kind">): ReadTool => ({ kind: "read", ...t }) as unknown as ReadTool;
const write = <S extends z.ZodType>(t: Omit<WriteTool<S>, "kind">): WriteTool => ({ kind: "write", ...t }) as unknown as WriteTool;

interface Visual {
  id: string;
  url: string;
  caption: string;
  count: number;
}

const generateSlotsVisual = read({
  name: "generate_slots_visual",
  agent: "communication",
  description: "Génère l'image des créneaux libres des prochains jours aux couleurs du coach (story 1080×1920 ou post 1080×1350), sans la publier.",
  schema: z.object({ format: z.enum(["story", "post"]).default("story"), horizonDays: z.number().int().min(1).max(14).default(7) }),
  async run(ctx, input) {
    const v = await ctx.api<Visual>("POST", "/v1/instagram/visual", input);
    return {
      data: { slots: v.count, caption: v.caption },
      cards: [{ type: "image", url: v.url, format: input.format, caption: v.caption, count: v.count }],
    };
  },
});

const publishInstagram = write({
  name: "publish_instagram",
  agent: "communication",
  sensitive: true,
  description: "Publie les créneaux libres des prochains jours sur Instagram (story ou post), avec l'image générée. Le coach valide avant publication.",
  schema: z.object({
    format: z.enum(["story", "post"]).default("story"),
    horizonDays: z.number().int().min(1).max(14).default(7),
    caption: z.string().max(2200).nullable().optional(),
  }),
  async prepare(ctx, input) {
    const status = await ctx.api<{ connected: boolean; username: string | null }>("GET", "/v1/instagram");
    if (!status.connected) throw new ToolError("Instagram n'est pas connecté : le coach doit le connecter dans Menu → Instagram.");
    const v = await ctx.api<Visual>("POST", "/v1/instagram/visual", { format: input.format, horizonDays: input.horizonDays });
    const caption = input.caption ?? v.caption;
    return {
      summary: `Publier ${input.format === "story" ? "une story" : "un post"} Instagram avec ${v.count} créneau${v.count > 1 ? "x" : ""} libre${v.count > 1 ? "s" : ""}`,
      details: [
        { label: "Compte", value: `@${status.username ?? ""}` },
        { label: "Format", value: input.format === "story" ? "Story (1080×1920)" : "Post (1080×1350)" },
        ...(input.format === "post" ? [{ label: "Légende", value: caption.slice(0, 300) }] : []),
      ],
      plan: { format: input.format, horizonDays: input.horizonDays, mediaId: v.id, caption },
      cards: [{ type: "image", url: v.url, format: input.format, caption, count: v.count }],
    };
  },
  async execute(ctx, plan) {
    const b = await ctx.api<{ id: string; status: string; providerId: string | null }>("POST", "/v1/instagram/drafts", { ...plan, publishNow: true });
    if (b.status !== "sent") throw new ToolError("La publication Instagram a échoué");
    return { result: { broadcastId: b.id, mediaId: b.providerId }, undo: null };
  },
});

interface Group {
  id: string;
  subject: string;
  centerName: string | null;
}

async function findGroup(ctx: Parameters<ReadTool["run"]>[0], name: string | null | undefined): Promise<Group> {
  const groups = await ctx.api<Group[]>("GET", "/v1/whatsapp/groups");
  if (!groups.length) throw new ToolError("Aucun groupe WhatsApp : le coach doit d'abord en créer un (Menu → WhatsApp → Annonces).");
  if (!name) {
    if (groups.length === 1) return groups[0]!;
    throw new ToolError(`Quel groupe ? ${groups.map((g) => g.subject).join(", ")}`);
  }
  const q = norm(name);
  const hits = groups.filter((g) => norm(g.subject).includes(q) || (g.centerName && norm(g.centerName).includes(q)));
  if (hits.length === 1) return hits[0]!;
  throw new ToolError(hits.length ? `Plusieurs groupes correspondent : ${hits.map((g) => g.subject).join(", ")}` : `Aucun groupe « ${name} ». Groupes : ${groups.map((g) => g.subject).join(", ")}`);
}

const scheduleWhatsappBroadcast = write({
  name: "schedule_whatsapp_broadcast",
  agent: "communication",
  sensitive: true,
  description:
    "Annonce les créneaux libres dans un groupe WhatsApp du coach : maintenant (sans weekday ni time), ou chaque semaine au jour et à l'heure donnés (weekday 1 = lundi … 7 = dimanche), avec validation de chaque annonce par le coach.",
  schema: z.object({
    group: z.string().nullable().optional(),
    weekday: z.number().int().min(1).max(7).nullable().optional(),
    time: hhmm.nullable().optional(),
    horizonDays: z.number().int().min(1).max(14).default(7),
  }),
  async prepare(ctx, input) {
    const g = await findGroup(ctx, input.group);
    if (input.weekday && input.time) {
      return {
        summary: `Annoncer chaque ${DAYS[input.weekday - 1]} à ${hm(input.time)} les créneaux libres dans « ${g.subject} »`,
        details: [
          { label: "Groupe", value: g.subject },
          { label: "Période annoncée", value: `${input.horizonDays} jours` },
          { label: "Validation", value: "chaque annonce t'est proposée avant envoi" },
        ],
        plan: { mode: "rule", groupId: g.id, weekday: input.weekday, time: input.time, horizonDays: input.horizonDays },
      };
    }
    const preview = await ctx.api<{ text: string | null; count: number }>("POST", "/v1/broadcasts/preview", { horizonDays: input.horizonDays });
    if (!preview.text) throw new ToolError("Aucun créneau libre sur la période : rien à annoncer.");
    return {
      summary: `Envoyer maintenant ${preview.count} créneau${preview.count > 1 ? "x" : ""} libre${preview.count > 1 ? "s" : ""} dans « ${g.subject} »`,
      details: [
        { label: "Groupe", value: g.subject },
        { label: "Message", value: preview.text.slice(0, 600) },
      ],
      plan: { mode: "now", groupId: g.id, text: preview.text },
    };
  },
  async execute(ctx, plan) {
    if (plan.mode === "rule") {
      const rule = await ctx.api<{ id: string }>("POST", "/v1/broadcast-rules", {
        channel: "whatsapp_group",
        waGroupId: plan.groupId,
        weekday: plan.weekday,
        time: plan.time,
        horizonDays: plan.horizonDays,
        requireApproval: true,
      });
      return { result: { ruleId: rule.id }, undo: { ruleId: rule.id } };
    }
    const sent = await ctx.api<{ id: string }>("POST", `/v1/whatsapp/groups/${plan.groupId}/messages`, { text: plan.text });
    return { result: { messageId: sent.id }, undo: null };
  },
  async undo(ctx, undo) {
    await ctx.api("DELETE", `/v1/broadcast-rules/${undo.ruleId}`);
  },
});

export const COMMUNICATION_TOOLS: Tool[] = [generateSlotsVisual, publishInstagram, scheduleWhatsappBroadcast];
