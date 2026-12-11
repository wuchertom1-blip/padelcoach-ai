import { DateTime } from "luxon";

/**
 * WhatsApp helpers shared by the API and the app: chat export parsing, the coach's style profile,
 * few-shot example retrieval and the weekly free-slots announcement.
 */

export interface ChatLine {
  at: string;
  author: string;
  text: string;
}

// Android: "12/03/2026 18:42 - Tom: text"  ·  iOS: "[12/03/2026 18:42:10] Tom: text" (also with commas, 2-digit years).
const LINE = /^‎?\[?(\d{1,2})[/.](\d{1,2})[/.](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\]?\s*(?:-\s*)?([^:]{1,60}):\s([\s\S]*)$/;
const SKIP = /^(<.*(omis|omitted|absent).*>|‎?(image|vidéo|audio|sticker|GIF) (absente|omis|omitted)|Ce message a été supprimé|This message was deleted|null)$/i;

export function parseChatExport(text: string, zone = "Europe/Paris"): ChatLine[] {
  const out: ChatLine[] = [];
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.replace(/[  ]/g, " ");
    const m = LINE.exec(line);
    if (m) {
      const [, d, mo, y, h, mi, s, author, body] = m;
      const year = y!.length === 2 ? 2000 + Number(y) : Number(y);
      const at = DateTime.fromObject(
        { year, month: Number(mo), day: Number(d), hour: Number(h), minute: Number(mi), second: Number(s ?? 0) },
        { zone },
      );
      const msg = body!.trim();
      if (!at.isValid || SKIP.test(msg)) continue;
      out.push({ at: at.toUTC().toISO()!, author: author!.trim(), text: msg });
    } else if (out.length && line.trim()) {
      out[out.length - 1]!.text += `\n${line}`;
    }
  }
  return out;
}

/** Authors of an export, most active first (to let the coach pick himself). */
export function chatAuthors(lines: ChatLine[]): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const l of lines) counts.set(l.author, (counts.get(l.author) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

export interface QaPair {
  question: string;
  answer: string;
}

/** Student message(s) followed by the coach's reply within 12 h → one example. */
export function buildPairs(lines: { author: string; text: string; at: string }[], isCoach: (author: string) => boolean): QaPair[] {
  const pairs: QaPair[] = [];
  let q: string[] = [];
  let qAt = 0;
  let a: string[] = [];
  const flush = () => {
    if (q.length && a.length) pairs.push({ question: q.join("\n").slice(0, 600), answer: a.join("\n").slice(0, 600) });
    q = [];
    a = [];
  };
  for (const l of lines) {
    const t = Date.parse(l.at);
    if (isCoach(l.author)) {
      if (q.length && t - qAt < 12 * 3600_000) a.push(l.text);
    } else {
      if (a.length) flush();
      if (!q.length) qAt = t;
      q.push(l.text);
    }
  }
  flush();
  return pairs;
}

export const FAQ_TOPICS = {
  price: /(tarif|prix|c.est combien|combien (pour|le|la|un|une|ça|ca)\b|co[uû]te|€)/,
  cancel: /(annul|d[ée]commander|report)/,
  level: /(niveau|d[ée]butant|confirm[ée]|progress)/,
  gear: /(raquette|mat[ée]riel|chaussure|balle)/,
  late: /(retard|en retard|j'arrive)/,
  weather: /(m[ée]t[ée]o|pluie|pleut|vent|froid)/,
  parking: /(parking|garer|stationn)/,
  payment: /(payer|paiement|virement|esp[eè]ces|carte|lien)/,
} as const;
export type FaqTopic = keyof typeof FAQ_TOPICS;

export function faqTopic(text: string): FaqTopic | null {
  const t = text.toLowerCase();
  for (const [k, re] of Object.entries(FAQ_TOPICS)) if (re.test(t)) return k as FaqTopic;
  return null;
}

export interface StyleProfile {
  address: "tu" | "vous";
  /** 0 = formal, 1 = very casual */
  familiarity: number;
  emojis: string[];
  /** Share of messages with at least one emoji. */
  emojiRate: number;
  avgWords: number;
  greetings: string[];
  signoffs: string[];
  expressions: string[];
  /** Hours (0-23, coach time zone) when the coach never answered in the history. */
  quietHours: number[];
  faq: Partial<Record<FaqTopic, string>>;
  /** Free text the coach adds ("never offer a slot before 9am on weekends"). */
  notes: string;
  sampleSize: number;
}

export const DEFAULT_STYLE: StyleProfile = {
  address: "tu",
  familiarity: 0.6,
  emojis: ["🎾"],
  emojiRate: 0.3,
  avgWords: 18,
  greetings: ["Salut"],
  signoffs: [],
  expressions: [],
  quietHours: [],
  faq: {},
  notes: "",
  sampleSize: 0,
};

const EMOJI = /\p{Extended_Pictographic}/gu;
const HAS_EMOJI = /\p{Extended_Pictographic}/u;
const CASUAL = /\b(salut|yo|hello|coucou|top|nickel|ok|ouais|grave|t'inqui[eè]te|bisous?|a\+|\+\+|bg)\b/gi;
const GREETING = /^(salut|bonjour|hello|coucou|hey|yo|bonsoir)\b/i;
const SIGNOFF = /(à (bientôt|plus|\+|demain|tout à l'heure)|bonne (soirée|journée)|bisous|ciao|a\+|à toute)[^\n]{0,20}$/i;

function top<T>(items: T[], n: number): T[] {
  const counts = new Map<T, number>();
  for (const i of items) counts.set(i, (counts.get(i) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k);
}

/** Builds the style profile from what the coach wrote (and the pairs, for FAQ answers). */
export function analyzeStyle(
  coachMessages: { text: string; at: string }[],
  pairs: QaPair[],
  zone = "Europe/Paris",
): StyleProfile {
  if (coachMessages.length === 0) return { ...DEFAULT_STYLE };
  const texts = coachMessages.map((m) => m.text);
  const joined = ` ${texts.join(" \n ").toLowerCase()} `;
  const tu = (joined.match(/\b(tu|te|t'|toi|ton|ta|tes)\b/g) ?? []).length;
  const vous = (joined.match(/\b(vous|votre|vos)\b/g) ?? []).length;
  const emojis = texts.flatMap((t) => t.match(EMOJI) ?? []);
  const withEmoji = texts.filter((t) => HAS_EMOJI.test(t)).length;
  const words = texts.map((t) => t.split(/\s+/).filter(Boolean).length);
  const casual = (joined.match(CASUAL) ?? []).length;
  const greetings = texts.map((t) => GREETING.exec(t.trim())?.[0]?.trim()).filter((g): g is string => Boolean(g));
  const signoffs = texts.map((t) => SIGNOFF.exec(t.trim())?.[0]?.trim()).filter((g): g is string => Boolean(g));
  // Recurring 2-3 word expressions
  const grams: string[] = [];
  for (const t of texts) {
    const w = t.toLowerCase().replace(/[^\p{L}' ]/gu, " ").split(/\s+/).filter(Boolean);
    for (let i = 0; i + 1 < w.length; i++) {
      const g2 = `${w[i]} ${w[i + 1]}`;
      if (w[i]!.length > 2 && w[i + 1]!.length > 2) grams.push(g2);
    }
  }
  const gramCounts = new Map<string, number>();
  for (const g of grams) gramCounts.set(g, (gramCounts.get(g) ?? 0) + 1);
  const expressions = [...gramCounts]
    .filter(([g, n]) => n >= Math.max(3, texts.length * 0.05) && !/^(je |tu |de |la |le |les |et |pour |pas )/.test(g))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([g]) => g);
  const hours = new Set(coachMessages.map((m) => DateTime.fromISO(m.at, { zone }).hour));
  const quietHours = coachMessages.length >= 30 ? Array.from({ length: 24 }, (_, h) => h).filter((h) => !hours.has(h)) : [];
  const faq: StyleProfile["faq"] = {};
  for (const p of pairs) {
    const topic = faqTopic(p.question);
    if (topic && !faq[topic]) faq[topic] = p.answer;
  }
  return {
    address: vous > tu * 1.5 ? "vous" : "tu",
    familiarity: Math.min(1, Math.round(((casual + emojis.length / 2) / texts.length) * 100) / 100),
    emojis: top(emojis, 4),
    emojiRate: Math.round((withEmoji / texts.length) * 100) / 100,
    avgWords: Math.round(words.reduce((a, b) => a + b, 0) / words.length),
    greetings: top(greetings.map(capitalize), 2),
    signoffs: top(signoffs.map((s) => s.toLowerCase()), 2),
    expressions,
    quietHours,
    faq,
    notes: "",
    sampleSize: texts.length,
  };
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

const TOPIC_LABEL: Record<FaqTopic, string> = {
  price: "tarifs",
  cancel: "annulation",
  level: "niveau",
  gear: "matériel",
  late: "retard",
  weather: "météo",
  parking: "parking",
  payment: "paiement",
};

/** The profile in plain French, shown to the coach. */
export function describeStyle(p: StyleProfile): string[] {
  const lines = [`Tu ${p.address === "tu" ? "tutoies" : "vouvoies"} tes élèves, sur un ton ${p.familiarity > 0.5 ? "familier" : p.familiarity > 0.2 ? "cordial" : "plutôt formel"}.`];
  if (p.emojis.length && p.emojiRate > 0.05) lines.push(`Tu utilises ${p.emojis.join(" et ")} (dans ${Math.round(p.emojiRate * 100)} % de tes messages).`);
  else lines.push("Tu n'utilises presque pas d'emojis.");
  lines.push(`Tes messages font ${p.avgWords <= 12 ? "1 ligne" : p.avgWords <= 30 ? "1 à 2 lignes" : "plusieurs lignes"} (${p.avgWords} mots en moyenne).`);
  if (p.greetings.length) lines.push(`Tu commences souvent par « ${p.greetings.join(" » ou « ")} ».`);
  if (p.signoffs.length) lines.push(`Tu termines souvent par « ${p.signoffs.join(" » ou « ")} ».`);
  if (p.expressions.length) lines.push(`Expressions fréquentes : ${p.expressions.map((e) => `« ${e} »`).join(", ")}.`);
  if (p.quietHours.length && p.quietHours.length < 24) lines.push(`Tu ne réponds jamais entre ${quietRange(p.quietHours)}.`);
  const topics = Object.keys(p.faq) as FaqTopic[];
  if (topics.length) lines.push(`Réponses types apprises : ${topics.map((t) => TOPIC_LABEL[t]).join(", ")}.`);
  if (p.notes.trim()) lines.push(`Tes règles : ${p.notes.trim()}`);
  return lines;
}

function quietRange(hours: number[]): string {
  const s = [...hours].sort((a, b) => a - b);
  // Longest run, wrapping around midnight
  let best = { start: s[0]!, len: 1 };
  for (const start of s) {
    let len = 1;
    while (s.includes((start + len) % 24) && len < 24) len++;
    if (len > best.len) best = { start, len };
  }
  return `${best.start}h et ${(best.start + best.len) % 24}h`;
}

const STOP = new Set("le la les un une des de du et ou a à au aux en est es je tu il on ce ca ça que qui quoi pour pas plus mais avec sur dans ton ta tes mon ma mes me te se y t s d l j c n qu".split(" "));

function tokens(s: string): Set<string> {
  return new Set(
    s
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 1 && !STOP.has(w)),
  );
}

/** Jaccard similarity on content words: enough to pick few-shot examples (no embedding service needed). */
export function similarity(a: string, b: string): number {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.size || !y.size) return 0;
  let inter = 0;
  for (const w of x) if (y.has(w)) inter++;
  return inter / (x.size + y.size - inter);
}

export function nearestExamples<T extends QaPair>(question: string, examples: T[], k = 4): (T & { score: number })[] {
  return examples
    .map((e) => ({ ...e, score: similarity(question, e.question) }))
    .filter((e) => e.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}

export interface AnnouncementSlot {
  startsAt: string;
  centerName: string;
}

/** The free-slots message posted in a WhatsApp group (grouped by day, then center). */
export function formatSlotsAnnouncement(
  slots: AnnouncementSlot[],
  opts: { zone: string; bookingUrl: string; title?: string; style?: Pick<StyleProfile, "emojis" | "address"> },
): string | null {
  if (slots.length === 0) return null;
  const ball = opts.style?.emojis.includes("🎾") || !opts.style ? "🎾" : (opts.style.emojis[0] ?? "");
  const byDay = new Map<string, Map<string, string[]>>();
  for (const s of [...slots].sort((a, b) => a.startsAt.localeCompare(b.startsAt))) {
    const dt = DateTime.fromISO(s.startsAt, { zone: opts.zone }).setLocale("fr");
    const day = dt.toFormat("cccc d LLLL");
    const centers = byDay.get(day) ?? new Map<string, string[]>();
    const list = centers.get(s.centerName) ?? [];
    const label = dt.toFormat(dt.minute ? "H'h'mm" : "H'h'");
    if (!list.includes(label)) list.push(label);
    centers.set(s.centerName, list);
    byDay.set(day, centers);
  }
  const lines = [`${ball} ${opts.title ?? "Créneaux libres cette semaine"}`.trim(), ""];
  for (const [day, centers] of byDay) {
    lines.push(`*${day.charAt(0).toUpperCase()}${day.slice(1)}*`);
    for (const [center, times] of centers) lines.push(`📍 ${center} : ${times.join(", ")}`);
    lines.push("");
  }
  lines.push(`👉 ${opts.style?.address === "vous" ? "Réservez" : "Réserve"} ici : ${opts.bookingUrl}`);
  return lines.join("\n");
}
