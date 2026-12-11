import { z } from "zod";

/**
 * Automations: trigger → conditions → action, all plain JSON so the coach can edit them in the app
 * or ask the chat. The engine (API) finds the events of each trigger; this module validates,
 * evaluates conditions and renders messages, so it is shared and unit-tested.
 */

export const triggerSchema = z.discriminatedUnion("type", [
  /** A lesson ended `delayHours` ago: one event per student who attended. */
  z.object({ type: z.literal("lesson_ended"), delayHours: z.number().int().min(0).max(72).default(2) }),
  /** No lesson for `days` days and nothing booked. */
  z.object({ type: z.literal("student_inactive"), days: z.number().int().min(7).max(365).default(30) }),
  /** The student just had their n-th lesson with the coach. */
  z.object({ type: z.literal("nth_lesson"), n: z.number().int().min(1).max(100).default(3), delayHours: z.number().int().min(0).max(72).default(3) }),
  /** Every week at a given time (coach's time zone). */
  z.object({ type: z.literal("weekly"), weekday: z.number().int().min(1).max(7), time: z.string().regex(/^\d{2}:\d{2}$/) }),
]);
export type Trigger = z.infer<typeof triggerSchema>;

export const CONDITION_FIELDS = [
  "student.lessonCount",
  "student.whatsappConsent",
  "student.hasEmail",
  "lesson.hasSharedNote",
  "lesson.sessionName",
  "lesson.centerName",
  "lesson.isGroup",
] as const;
export type ConditionField = (typeof CONDITION_FIELDS)[number];

export const conditionSchema = z.object({
  field: z.enum(CONDITION_FIELDS),
  op: z.enum(["eq", "neq", "gte", "lte", "contains"]),
  value: z.union([z.string().max(100), z.number(), z.boolean()]),
});
export type Condition = z.infer<typeof conditionSchema>;

export const actionSchema = z.discriminatedUnion("type", [
  /** Message to the student: WhatsApp if they agreed and the number is connected, email otherwise. */
  z.object({
    type: z.literal("message_student"),
    text: z.string().min(1).max(1000),
    channel: z.enum(["auto", "whatsapp", "email"]).default("auto"),
    subject: z.string().max(120).optional(),
  }),
  /** Email to the coach. */
  z.object({ type: z.literal("notify_coach"), text: z.string().min(1).max(1000) }),
  /** The coach's weekly recap (lessons, revenue, unpaid, courts, free slots). */
  z.object({ type: z.literal("weekly_recap") }),
]);
export type AutomationAction = z.infer<typeof actionSchema>;

export const automationInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  templateKey: z.string().max(40).nullable().default(null),
  trigger: triggerSchema,
  conditions: z.array(conditionSchema).max(5).default([]),
  action: actionSchema,
  requireApproval: z.boolean().default(false),
  enabled: z.boolean().default(true),
});
export type AutomationInput = z.infer<typeof automationInputSchema>;

/** What a condition can look at. Built by the engine for each event. */
export interface EventContext {
  student?: { firstName: string; lessonCount: number; whatsappConsent: boolean; hasEmail: boolean };
  lesson?: { sessionName: string; centerName: string; hasSharedNote: boolean; isGroup: boolean; date: string };
}

function fieldValue(ctx: EventContext, field: ConditionField): unknown {
  const [scope, key] = field.split(".") as ["student" | "lesson", string];
  return (ctx[scope] as Record<string, unknown> | undefined)?.[key];
}

export function evaluateConditions(conditions: Condition[], ctx: EventContext): boolean {
  return conditions.every((c) => {
    const v = fieldValue(ctx, c.field);
    if (v === undefined) return false;
    switch (c.op) {
      case "eq":
        return v === c.value;
      case "neq":
        return v !== c.value;
      case "gte":
        return typeof v === "number" && v >= Number(c.value);
      case "lte":
        return typeof v === "number" && v <= Number(c.value);
      case "contains":
        return String(v).toLowerCase().includes(String(c.value).toLowerCase());
    }
  });
}

/** Placeholders the coach can use in messages. */
export const PLACEHOLDERS = ["prenom", "coach", "seance", "date", "lien_reservation", "lien_compte_rendu", "lien_avis"] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];

/** Replaces {prenom}, {coach}… Unknown placeholders stay as typed; missing values become empty. */
export function renderMessage(text: string, values: Partial<Record<Placeholder, string>>): string {
  return text
    .replace(/\{([a-z_]+)\}/g, (m, key: string) => ((PLACEHOLDERS as readonly string[]).includes(key) ? (values[key as Placeholder] ?? "") : m))
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

export function describeTrigger(t: Trigger, weekdays = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]): string {
  switch (t.type) {
    case "lesson_ended":
      return t.delayHours ? `${t.delayHours} h après la fin d'un cours` : "À la fin d'un cours";
    case "student_inactive":
      return `Élève sans cours depuis ${t.days} jours`;
    case "nth_lesson":
      return `Après le ${t.n}${t.n === 1 ? "er" : "e"} cours d'un élève`;
    case "weekly":
      return `Chaque ${weekdays[t.weekday - 1]} à ${t.time.replace(":", "h").replace(/h00$/, "h")}`;
  }
}

/** Ready-made automations (the spec's list). Reminders 24 h / 2 h are built in since phase 2. */
export const AUTOMATION_TEMPLATES: (AutomationInput & { templateKey: string; description: string })[] = [
  {
    templateKey: "post_lesson_report",
    name: "Compte rendu après le cours",
    description: "2 h après le cours, l'élève reçoit le lien vers ton compte rendu partagé.",
    trigger: { type: "lesson_ended", delayHours: 2 },
    conditions: [{ field: "lesson.hasSharedNote", op: "eq", value: true }],
    action: { type: "message_student", channel: "auto", text: "Salut {prenom} ! Ton compte rendu du cours du {date} est dispo 👉 {lien_compte_rendu}" },
    requireApproval: false,
    enabled: true,
  },
  {
    templateKey: "inactive_30",
    name: "Relance des élèves inactifs",
    description: "Un petit message aux élèves qui ne sont pas venus depuis 30 jours et n'ont rien de réservé.",
    trigger: { type: "student_inactive", days: 30 },
    conditions: [],
    action: { type: "message_student", channel: "auto", text: "Salut {prenom}, ça fait un moment ! Envie de reprendre ? Mes créneaux libres sont ici 👉 {lien_reservation}" },
    requireApproval: true,
    enabled: true,
  },
  {
    templateKey: "review_after_3",
    name: "Demande d'avis après le 3e cours",
    description: "Après le 3e cours, l'élève est invité à laisser un avis (lien Google à renseigner).",
    trigger: { type: "nth_lesson", n: 3, delayHours: 3 },
    conditions: [],
    action: { type: "message_student", channel: "auto", text: "Merci pour ces 3 cours {prenom} 🙏 Si tu as 30 secondes, ton avis m'aide beaucoup : {lien_avis}" },
    requireApproval: false,
    enabled: true,
  },
  {
    templateKey: "weekly_recap",
    name: "Récap de la semaine",
    description: "Le dimanche soir, un résumé : cours, chiffre d'affaires, impayés, terrains à réserver, créneaux libres.",
    trigger: { type: "weekly", weekday: 7, time: "19:00" },
    conditions: [],
    action: { type: "weekly_recap" },
    requireApproval: false,
    enabled: true,
  },
];

// ---------------------------------------------------------------------------
// Custom agents
// ---------------------------------------------------------------------------

export const AGENT_CHANNELS = ["app", "whatsapp", "instagram_dm"] as const;

export const customAgentInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  templateKey: z.string().max(40).nullable().default(null),
  address: z.enum(["tu", "vous"]).default("tu"),
  emojis: z.boolean().default(true),
  instructions: z.string().max(4000).default(""),
  tools: z.array(z.string().max(60)).max(30).default([]),
  channels: z.array(z.enum(AGENT_CHANNELS)).min(1).default(["app"]),
  enabled: z.boolean().default(true),
});
export type CustomAgentInput = z.infer<typeof customAgentInputSchema>;

/** Tools a custom agent can be given, by channel. Student-facing channels only get student tools. */
export const AGENT_TOOLS = {
  app: [
    "list_lessons",
    "list_free_slots",
    "create_availability",
    "move_lesson",
    "book_court",
    "get_student_history",
    "add_lesson_note",
    "create_training_plan",
    "send_tip",
    "list_unpaid",
    "mark_paid",
    "send_payment_links",
    "export_accounting",
    "generate_slots_visual",
    "publish_instagram",
    "schedule_whatsapp_broadcast",
  ],
  student: ["find_openings", "my_bookings", "cancel_booking", "join_waitlist"],
} as const;

export const AGENT_TEMPLATES: (CustomAgentInput & { templateKey: string; description: string })[] = [
  {
    templateKey: "booking_assistant",
    name: "Assistant réservations",
    description: "Répond à tes élèves sur WhatsApp, propose tes créneaux libres et gère les annulations.",
    address: "tu",
    emojis: true,
    instructions: "Sois chaleureux et bref. Propose toujours 2 ou 3 créneaux maximum. Pour un cours collectif, rappelle qu'il faut 3 inscrits minimum.",
    tools: ["find_openings", "my_bookings", "cancel_booking", "join_waitlist"],
    channels: ["whatsapp"],
    enabled: true,
  },
  {
    templateKey: "community_manager",
    name: "Community manager",
    description: "Prépare tes stories et annonces de créneaux libres.",
    address: "tu",
    emojis: true,
    instructions: "Ton dynamique, phrases courtes. Termine les légendes par mes hashtags.",
    tools: ["list_free_slots", "generate_slots_visual", "publish_instagram", "schedule_whatsapp_broadcast"],
    channels: ["app"],
    enabled: true,
  },
  {
    templateKey: "secretary",
    name: "Secrétaire paiements",
    description: "Suit les impayés, envoie les liens de paiement et prépare l'export comptable.",
    address: "vous",
    emojis: false,
    instructions: "Ton professionnel et courtois. Résume toujours le total dû.",
    tools: ["list_unpaid", "mark_paid", "send_payment_links", "export_accounting"],
    channels: ["app"],
    enabled: true,
  },
  {
    templateKey: "session_planner",
    name: "Préparateur de séances",
    description: "Prépare les plans de progression et retrouve l'historique de tes élèves.",
    address: "tu",
    emojis: false,
    instructions: "Appuie-toi sur l'historique de l'élève et ses catégories faibles. Propose des exercices concrets.",
    tools: ["get_student_history", "create_training_plan", "add_lesson_note", "send_tip"],
    channels: ["app"],
    enabled: true,
  },
];
