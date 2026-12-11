import type { LlmBlock, LlmMessage, LlmProvider, LlmRequest, LlmResponse } from "./llm.js";

/**
 * Rule-based stand-in for the LLM: understands the V1 example requests in French and drives
 * the same tool loop as the real model. Used for the demo without an API key, and in tests,
 * where answers must be deterministic. It is not meant to be clever.
 */

const WEEKDAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const MONTHS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];

export const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

type Intent = "availability" | "move" | "history" | "note" | "plan" | "unpaid" | "tip" | "agenda" | "slots" | "export" | "instagram" | "announce" | "automation";

export function detectIntent(text: string): Intent | null {
  const t = norm(text);
  if (/(automati|demande (un |d.)?avis|recap|inactif)/.test(t)) return "automation";
  if (/(instagram|\bstory\b|\bstories\b|\binsta\b)/.test(t)) return "instagram";
  if (/(annonce|groupe whatsapp|dans le groupe|sur le groupe)/.test(t)) return "announce";
  if (/\bdispos?\b|disponibilit/.test(t) && /(ajoute|cree|ouvre|mets?)/.test(t)) return "availability";
  if (/(deplace|decale|bouge|reporte)/.test(t)) return "move";
  if (/(qui me doit|impaye|me doi(t|vent)|lien de paiement|relance)/.test(t)) return "unpaid";
  if (/(export|comptab)/.test(t)) return "export";
  if (/plan de \d+ seances?|prepare.*plan/.test(t)) return "plan";
  if (/(combien de cours|historique|qu.est.ce qu.on a travaille|ou en est)/.test(t)) return "history";
  if (/termine|on a (fait|travaille)/.test(t)) return "note";
  if (/(conseil|astuce|exercice).*(a|pour) [a-z]/.test(t) && /(envoie|partage)/.test(t)) return "tip";
  if (/(creneaux? libres?|quand (suis|je suis) libre|dispo.*libre)/.test(t)) return "slots";
  if (/(planning|agenda|mes cours|cours (de )?(demain|aujourd|cette semaine))/.test(t)) return "agenda";
  return null;
}

export const INTENT_AGENT: Record<Intent, "planning" | "coach" | "admin" | "communication" | "automation"> = {
  automation: "automation",
  instagram: "communication",
  announce: "communication",
  availability: "planning",
  move: "planning",
  agenda: "planning",
  slots: "planning",
  history: "coach",
  note: "coach",
  plan: "coach",
  tip: "coach",
  unpaid: "admin",
  export: "admin",
};

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
/** 1 = Monday … 7 = Sunday */
const isoWeekday = (d: Date) => ((d.getUTCDay() + 6) % 7) + 1;

function nextWeekday(from: Date, weekday: number, strictlyAfter = true): Date {
  let d = strictlyAfter ? addDays(from, 1) : from;
  while (isoWeekday(d) !== weekday) d = addDays(d, 1);
  return d;
}

function parseDay(word: string, today: Date, after?: Date): string | null {
  const w = norm(word);
  if (w === "demain") return iso(addDays(today, 1));
  if (w === "aujourd'hui" || w === "aujourdhui") return iso(today);
  if (w === "apres-demain") return iso(addDays(today, 2));
  const wd = WEEKDAYS.indexOf(w);
  if (wd >= 0) return iso(nextWeekday(after ?? today, wd + 1));
  return null;
}

function capitalizedNameAfter(text: string, re: RegExp): string | null {
  const m = text.match(re);
  return m?.[1] ?? null;
}

const NAME = "([A-ZÀ-Ý][a-zà-ÿ'-]+)";

function todayFrom(context: string | undefined): Date {
  const m = context?.match(/(\d{4}-\d{2}-\d{2})/);
  return new Date(`${m ? m[1] : new Date().toISOString().slice(0, 10)}T00:00:00Z`);
}

function hours(t: string): [string, string] | null {
  const m = norm(t).match(/(\d{1,2})\s*h\s*(\d{2})?\s*(?:-|a|à|jusqu.a)\s*(\d{1,2})\s*h\s*(\d{2})?/);
  if (!m) return null;
  return [`${pad(Number(m[1]))}:${m[2] ?? "00"}`, `${pad(Number(m[3]))}:${m[4] ?? "00"}`];
}

function monthRange(t: string, today: Date): [string, string] {
  const n = norm(t);
  const idx = MONTHS.findIndex((m) => n.includes(m));
  if (idx >= 0) {
    const year = idx < today.getUTCMonth() ? today.getUTCFullYear() + 1 : today.getUTCFullYear();
    const first = new Date(Date.UTC(year, idx, 1));
    const last = new Date(Date.UTC(year, idx + 1, 0));
    return [iso(first < today ? today : first), iso(last)];
  }
  if (/semaine prochaine/.test(n)) {
    const monday = nextWeekday(today, 1);
    return [iso(monday), iso(addDays(monday, 6))];
  }
  return [iso(today), iso(addDays(today, 30))];
}

function sinceDate(t: string, today: Date): string | null {
  const n = norm(t);
  const m = n.match(/depuis (?:le mois de |debut )?([a-z]+)/);
  if (!m) return null;
  const idx = MONTHS.indexOf(m[1]!);
  if (idx < 0) return null;
  const year = idx > today.getUTCMonth() ? today.getUTCFullYear() - 1 : today.getUTCFullYear();
  return iso(new Date(Date.UTC(year, idx, 1)));
}

/** Tool inputs for the first call of each intent. */
function firstCall(intent: Intent, text: string, today: Date): { name: string; input: Record<string, unknown> } | { text: string } {
  const n = norm(text);
  switch (intent) {
    case "automation": {
      if (/(pause|desactive|arrete|stoppe|reactive|relance.*a nouveau)/.test(n)) {
        const name = /avis/.test(n) ? "avis" : /recap/.test(n) ? "récap" : /inactif|relance/.test(n) ? "inactifs" : "compte rendu";
        return { name: "set_automation_enabled", input: { name, enabled: /reactive/.test(n) } };
      }
      const key = /avis/.test(n) ? "review_after_3" : /recap/.test(n) ? "weekly_recap" : /inactif|relance/.test(n) ? "inactive_30" : /compte rendu/.test(n) ? "post_lesson_report" : null;
      if (!key) return { name: "list_automations", input: {} };
      return { name: "create_automation", input: { templateKey: key } };
    }
    case "instagram":
      return { name: "publish_instagram", input: { format: /\bpost\b|publication|feed/.test(n) && !/story/.test(n) ? "post" : "story", horizonDays: 7 } };
    case "announce": {
      const day = WEEKDAYS.findIndex((d) => new RegExp(`(chaque|tous les) ${d}`).test(n));
      const time = hours(`${text} - 0h`)?.[0];
      return { name: "schedule_whatsapp_broadcast", input: day >= 0 && time ? { weekday: day + 1, time, horizonDays: 7 } : { horizonDays: 7 } };
    }
    case "availability": {
      const days = WEEKDAYS.map((d, i) => (n.includes(d) ? i + 1 : 0)).filter(Boolean);
      const h = hours(text);
      const center = text.match(/(?:^|\s)(?:à|au)\s+((?:club|centre|le|la)?\s*[A-ZÀ-Ý0-9][\w' -]*?)(?=\s+pour\b|\s+tout\b|\s+en\b|,|\.|$)/)?.[1]?.trim();
      if (days.length === 0 || !h) return { text: "Quels jours et quelles heures veux-tu ouvrir ? Par exemple : mardi et jeudi 18h-21h." };
      const [from, to] = monthRange(text, today);
      return { name: "create_availability", input: { center: center ?? "", weekdays: days, startTime: h[0], endTime: h[1], from, to } };
    }
    case "move": {
      const student = capitalizedNameAfter(text, new RegExp(`(?:cours|séance|seance) (?:de|d'|avec) ${NAME}`)) ?? capitalizedNameAfter(text, new RegExp(`\\b${NAME}\\b(?=.*\\bde (?:demain|aujourd))`));
      const words = n.split(/[^a-z'-]+/);
      const dayWords = words.filter((w) => parseDay(w, today) !== null);
      const fromDate = dayWords[0] ? parseDay(dayWords[0], today) : null;
      const toDate = dayWords[1] ? parseDay(dayWords[1], today, fromDate ? new Date(`${fromDate}T00:00:00Z`) : today) : null;
      if (!student || !fromDate || !toDate) return { text: "Quel cours dois-je déplacer, et à quel jour ?" };
      const time = hours(`${text} - 0h`)?.[0];
      return {
        name: "move_lesson",
        input: { student, date: fromDate, newDate: toDate, newTime: /meme heure/.test(n) || !time ? null : time, notify: /(previens|prevenir|informe|dis.lui)/.test(n) },
      };
    }
    case "history": {
      const student = capitalizedNameAfter(text, new RegExp(`(?:a pris|pour|de|avec) ${NAME}`)) ?? capitalizedNameAfter(text, new RegExp(`\\b${NAME}\\b`));
      return { name: "get_student_history", input: { student, since: sinceDate(text, today) } };
    }
    case "note": {
      const student = capitalizedNameAfter(text, new RegExp(`avec ${NAME}`)) ?? capitalizedNameAfter(text, new RegExp(`^(?:Cours )?(?:de )?${NAME}`));
      const worked = text.match(/on a (?:fait|travaillé|travaille)\s+(.+?)(?:,|\.|;| et (?:il|elle)\b|$)/i)?.[1]?.trim() ?? "";
      const toImprove = text.match(/doit (?:travailler|bosser|améliorer|ameliorer)\s+(.+?)(?:\.|$)/i)?.[1]?.trim() ?? "";
      return { name: "add_lesson_note", input: { student, worked, toImprove, date: null } };
    }
    case "plan": {
      const count = Number(n.match(/plan de (\d+)/)?.[1] ?? 4);
      const student = capitalizedNameAfter(text, new RegExp(`pour ${NAME}`));
      const goal = text.match(/objectif\s*:?\s*(.+?)(?:\.|$)/i)?.[1]?.trim() ?? "Progresser";
      const themes = ["Placement et déplacements", "Volée et jeu au filet", "Bandeja et víbora", "Sorties de vitre", "Smash et finition", "Match à thème et bilan"];
      return {
        name: "create_training_plan",
        input: {
          student,
          title: `Plan ${count} séances : ${goal}`,
          goal,
          sessions: Array.from({ length: count }, (_, i) => ({ title: themes[i % themes.length], focus: "" })),
        },
      };
    }
    case "unpaid":
      return { name: "list_unpaid", input: {} };
    case "export": {
      const [from, to] = monthRange(text, today);
      return { name: "export_accounting", input: { from, to } };
    }
    case "tip": {
      const student = capitalizedNameAfter(text, new RegExp(`(?:à|a|pour) ${NAME}`));
      const tip = text.match(/:\s*(.+)$/)?.[1] ?? "Travaille ton placement au filet : reste en position d'attente, raquette haute.";
      return { name: "send_tip", input: { student, text: tip } };
    }
    case "agenda": {
      const from = /demain/.test(n) ? iso(addDays(today, 1)) : iso(today);
      const to = /semaine/.test(n) ? iso(addDays(today, 7)) : from;
      return { name: "list_lessons", input: { from, to } };
    }
    case "slots":
      return { name: "list_free_slots", input: { from: iso(today), to: iso(addDays(today, 7)), sessionType: null, center: null } };
  }
}

function safeJson(s: string): any {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

/** What to say once the tools have answered. */
function closingText(intent: Intent, results: { name: string; content: string; isError?: boolean }[], text: string): LlmBlock | { name: string; input: Record<string, unknown> } {
  const last = results[results.length - 1]!;
  if (last.isError) return { type: "text", text: `Je n'ai pas pu le faire : ${last.content}` };
  const raw = safeJson(last.content);
  const data = raw && typeof raw === "object" && "data" in raw ? raw.data : raw;
  if (data?.status === "proposed") return { type: "text", text: `${data.summary}. Je te laisse valider.` };
  if (data?.status === "executed") return { type: "text", text: `C'est fait : ${data.summary}.` };
  switch (intent) {
    case "history": {
      if (!data) break;
      const topics = (data.topCategories ?? []).slice(0, 3).map((c: { name: string }) => c.name.toLowerCase());
      const work = (data.recentWork ?? []).slice(0, 2).map((w: { worked: string }) => w.worked.replace(/[.\s]+$/, "")).filter(Boolean);
      return {
        type: "text",
        text: `${data.student} a pris ${data.lessonCount} cours${data.since ? " depuis le " + data.sinceLabel : ""}.${
          topics.length ? ` Vous avez surtout travaillé : ${topics.join(", ")}.` : ""
        }${work.length ? ` Dernièrement : ${work.join(" ; ")}.` : ""}`,
      };
    }
    case "unpaid": {
      if (last.name === "list_unpaid" && /(envoie|lien|relance)/.test(norm(text)) && data?.items?.length) {
        return { name: "send_payment_links", input: { bookingIds: data.items.map((i: { bookingId: string }) => i.bookingId) } };
      }
      if (last.name === "list_unpaid") {
        return data?.items?.length
          ? { type: "text", text: `${data.items.length} paiement(s) en attente pour ${data.totalLabel}. Tu veux que j'envoie les liens de paiement ?` }
          : { type: "text", text: "Personne ne te doit d'argent, tout est réglé." };
      }
      break;
    }
    case "agenda":
      return { type: "text", text: data?.lessons?.length ? `Tu as ${data.lessons.length} cours sur cette période.` : "Aucun cours sur cette période." };
    case "slots":
      return { type: "text", text: data?.slots?.length ? `J'ai trouvé ${data.slots.length} créneaux libres.` : "Aucun créneau libre sur cette période." };
    case "automation":
      if (data?.automations) {
        return {
          type: "text",
          text: data.automations.length
            ? `Tu as ${data.automations.length} automatisation(s) : ${data.automations.map((a: { name: string; when: string }) => `${a.name} (${a.when.toLowerCase()})`).join(", ")}.`
            : "Aucune automatisation pour l'instant. Je peux par exemple relancer les élèves inactifs ou demander un avis après le 3e cours.",
        };
      }
      break;
    case "export":
      return { type: "text", text: data?.rows !== undefined ? `Export prêt : ${data.rows} paiements, total ${data.totalLabel}.` : "Export prêt." };
  }
  return { type: "text", text: "C'est fait." };
}

export class FakeLlmProvider implements LlmProvider {
  readonly id = "fake";
  /** Requests seen, for tests. */
  readonly requests: LlmRequest[] = [];

  async complete(req: LlmRequest): Promise<LlmResponse> {
    this.requests.push(req);
    const today = todayFrom(req.context);
    const turnStart = lastUserTextIndex(req.messages);
    const text = turnStart >= 0 ? textOf(req.messages[turnStart]!) : "";
    const intent = detectIntent(text);
    const results = toolResultsSince(req.messages, turnStart);

    let out: LlmBlock;
    if (req.tools.some((t) => t.name === "find_openings")) {
      out = studentTurn(text, results, today, req.context ?? "");
    } else if (req.tools.some((t) => t.name === "route_to_agent")) {
      out = intent
        ? { type: "tool_use", id: toolId(), name: "route_to_agent", input: { agent: INTENT_AGENT[intent], reason: intent } }
        : {
            type: "text",
            text: "Je peux gérer ton planning (dispos, déplacer un cours), le suivi de tes élèves (bilan, plan de séances, historique), les paiements (impayés, liens de paiement) et tes annonces (groupe WhatsApp, story Instagram). Que veux-tu faire ?",
          };
    } else if (!intent) {
      out = { type: "text", text: "Je n'ai pas compris. Peux-tu reformuler ?" };
    } else if (results.length === 0) {
      const first = firstCall(intent, text, today);
      out = "text" in first ? { type: "text", text: first.text } : { type: "tool_use", id: toolId(), ...first };
    } else {
      const next = closingText(intent, results, text);
      out = "type" in next ? next : { type: "tool_use", id: toolId(), ...next };
    }

    if (out.type === "text" && req.onText) {
      for (const piece of out.text.match(/[^.!?]+[.!?]?\s*/g) ?? [out.text]) req.onText(piece);
    }
    return {
      content: [out],
      stopReason: out.type === "tool_use" ? "tool_use" : "end_turn",
      usage: { inputTokens: 200, outputTokens: 40, cacheReadTokens: 0, cacheWriteTokens: 0 },
      model: "fake",
    };
  }
}

let seq = 0;
const toolId = () => `toolu_fake_${++seq}`;

function textOf(m: LlmMessage): string {
  return m.content
    .filter((b): b is Extract<LlmBlock, { type: "text" }> => b.type === "text")
    .map((b) => b.text)
    .join(" ");
}

function lastUserTextIndex(messages: LlmMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === "user" && m.content.some((b) => b.type === "text")) return i;
  }
  return -1;
}

function toolResultsSince(messages: LlmMessage[], start: number) {
  const names = new Map<string, string>();
  const out: { name: string; content: string; isError?: boolean }[] = [];
  for (const m of messages.slice(start + 1)) {
    for (const b of m.content) {
      if (b.type === "tool_use") names.set(b.id, b.name);
      if (b.type === "tool_result") out.push({ name: names.get(b.toolUseId) ?? "", content: b.content, isError: b.isError });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Student booking agent (WhatsApp)
// ---------------------------------------------------------------------------

type StudentIntent = "escalate" | "cancel" | "mine" | "openings" | "waitlist" | "other";

export function detectStudentIntent(text: string): StudentIntent {
  const t = norm(text);
  if (/(tarif special|reduc|remise|pas content|decu|nul\b|rembourse|plainte|inadmissible|enerve|arnaque)/.test(t)) return "escalate";
  if (/(liste d.attente|previens.moi|si une place se libere)/.test(t)) return "waitlist";
  if (/annul/.test(t)) return "cancel";
  if (/(mes cours|mon (prochain )?cours|j.ai cours quand|quand est mon)/.test(t)) return "mine";
  if (/(reste|dispo|creneau|libre|de la place|une place|reserver|cours (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demain))/.test(t)) return "openings";
  return "other";
}

function dayIn(text: string, today: Date): string | null {
  for (const w of norm(text).split(/[^a-z'-]+/)) {
    const d = parseDay(w, today);
    if (d) return d;
  }
  return null;
}

function studentTurn(text: string, results: { name: string; content: string; isError?: boolean }[], today: Date, context: string): LlmBlock {
  const tu = !/vouvoie/.test(context);
  const call = (name: string, input: Record<string, unknown>): LlmBlock => ({ type: "tool_use", id: toolId(), name, input });
  const say = (t: string): LlmBlock => ({ type: "text", text: t });
  const intent = detectStudentIntent(text);
  const last = results[results.length - 1];
  const data = last ? studentJson(last.content) : null;
  if (last?.isError) return say(last.content);
  switch (intent) {
    case "escalate":
      return last ? say(tu ? "Je transmets au coach, il te répond très vite." : "Je transmets au coach, il vous répond très vite.") : call("escalate", { reason: "demande hors règles ou mécontentement" });
    case "cancel":
      if (!last) return call("my_bookings", {});
      if (last.name === "my_bookings") {
        const list = (data?.bookings ?? []) as { ref: number }[];
        return list.length ? call("cancel_booking", { ref: list[0]!.ref }) : say(tu ? "Tu n'as aucun cours à venir." : "Vous n'avez aucun cours à venir.");
      }
      return say(String(data?.message ?? "C'est annulé."));
    case "mine": {
      if (!last) return call("my_bookings", {});
      const list = (data?.bookings ?? []) as { when: string; center: string }[];
      if (!list.length) return say(tu ? "Tu n'as aucun cours à venir." : "Vous n'avez aucun cours à venir.");
      return say(`${tu ? "Tes" : "Vos"} prochains cours : ${list.map((b) => `${b.when} à ${b.center}`).join(", ")}.`);
    }
    case "waitlist": {
      const date = dayIn(text, today) ?? iso(addDays(today, 1));
      return last ? say(String(data?.message ?? "C'est noté.")) : call("join_waitlist", { date });
    }
    case "openings": {
      const date = dayIn(text, today);
      if (!last) return call("find_openings", date ? { date } : {});
      const n = (data?.openings ?? []).length as number;
      if (!n) return say(tu ? "Plus rien de libre ce jour-là 😕 Je peux te mettre sur liste d'attente si tu veux." : "Plus rien de libre ce jour-là. Je peux vous mettre sur liste d'attente.");
      return say(tu ? `J'ai ${n} créneau${n > 1 ? "x" : ""} pour toi 👇 Choisis dans la liste.` : `J'ai ${n} créneau${n > 1 ? "x" : ""} disponible${n > 1 ? "s" : ""}, choisissez dans la liste.`);
    }
    default: {
      const known = context.match(/Réponse habituelle du coach à une question proche : (.+)/);
      if (known) return say(known[1]!.trim());
      return last ? say(tu ? "Bonne question, je demande au coach et il te répond." : "Je demande au coach, il vous répond rapidement.") : call("escalate", { reason: "question sans réponse connue" });
    }
  }
}

function studentJson(s: string): any {
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" && "data" in v ? v.data : v;
  } catch {
    return null;
  }
}
