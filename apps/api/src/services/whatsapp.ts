import { DEFAULT_STYLE, type StyleProfile, analyzeStyle, buildPairs } from "@padelcoach/core";
import type { InboundMessage, OutboundContent, WebhookBatch } from "@padelcoach/integrations";
import { HTTPException } from "hono/http-exception";
import type { Deps } from "../context.js";
import { decrypt, encrypt } from "../crypto.js";
import { asSystem, iso, type Tx } from "../db.js";
import { coachEmail } from "./booking.js";
import { sendEmail } from "./notify.js";

export const WINDOW_MS = 24 * 3600_000;

export interface WaAccount {
  coachId: string;
  ownerId: string;
  phoneNumberId: string;
  accessToken: string;
  displayPhone: string;
  sandbox: boolean;
  metadata: Record<string, unknown>;
}

export const digits = (p: string | null | undefined) => (p ?? "").replace(/\D/g, "");

/** WhatsApp id (E.164 digits). National French numbers (06…) get the +33 prefix: the launch market. */
export const waNumber = (p: string | null | undefined) => {
  const d = digits(p);
  if (d.startsWith("00")) return d.slice(2);
  if (/^0\d{9}$/.test(d)) return `33${d.slice(1)}`;
  return d;
};

/** Same person if the last 9 digits match (06… vs +33 6…). */
export const samePhone = (a: string | null | undefined, b: string | null | undefined) => {
  const x = digits(a);
  const y = digits(b);
  return x.length >= 8 && y.length >= 8 && x.slice(-9) === y.slice(-9);
};

function toAccount(deps: Deps, row: Record<string, unknown>): WaAccount {
  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  const tokens = row.encryptedTokens ? JSON.parse(decrypt(row.encryptedTokens as string, deps.env.TOKEN_ENCRYPTION_KEY)) : {};
  return {
    coachId: row.coachId as string,
    ownerId: row.ownerId as string,
    phoneNumberId: row.externalId as string,
    accessToken: String(tokens.accessToken ?? ""),
    displayPhone: String(meta.displayPhone ?? ""),
    sandbox: Boolean(meta.sandbox),
    metadata: meta,
  };
}

export async function accountOf(deps: Deps, coachId: string): Promise<WaAccount | null> {
  const [row] = await deps.sql`
    select i.coach_id, c.owner_id, i.external_id, i.encrypted_tokens, i.metadata
    from integrations i join coaches c on c.id = i.coach_id
    where i.coach_id = ${coachId} and i.provider = 'whatsapp' and i.status = 'connected'`;
  return row ? toAccount(deps, row) : null;
}

export async function accountByPhoneNumberId(deps: Deps, phoneNumberId: string): Promise<WaAccount | null> {
  const [row] = await deps.sql`
    select i.coach_id, c.owner_id, i.external_id, i.encrypted_tokens, i.metadata
    from integrations i join coaches c on c.id = i.coach_id
    where i.provider = 'whatsapp' and i.external_id = ${phoneNumberId} and i.status = 'connected'`;
  return row ? toAccount(deps, row) : null;
}

export async function saveAccount(
  deps: Deps,
  coachId: string,
  a: { phoneNumberId: string; accessToken: string; displayPhone: string; wabaId?: string | null; coexistence?: boolean; sandbox?: boolean },
): Promise<void> {
  const meta = {
    displayPhone: a.displayPhone,
    wabaId: a.wabaId ?? null,
    coexistence: Boolean(a.coexistence),
    sandbox: Boolean(a.sandbox),
    connectedAt: new Date().toISOString(),
  };
  const enc = encrypt(JSON.stringify({ accessToken: a.accessToken }), deps.env.TOKEN_ENCRYPTION_KEY);
  await deps.sql`
    insert into integrations (coach_id, provider, status, encrypted_tokens, metadata, external_id)
    values (${coachId}, 'whatsapp', 'connected', ${enc}, ${deps.sql.json(meta)}, ${a.phoneNumberId})
    on conflict (coach_id, provider) do update set status = 'connected', encrypted_tokens = excluded.encrypted_tokens,
      metadata = excluded.metadata, external_id = excluded.external_id, updated_at = now()`;
}

export async function patchAccountMeta(deps: Deps, coachId: string, patch: Record<string, unknown>) {
  await deps.sql`
    update integrations set metadata = metadata || ${deps.sql.json(patch as never)}, updated_at = now()
    where coach_id = ${coachId} and provider = 'whatsapp'`;
}

// ---------------------------------------------------------------------------
// Conversations and messages
// ---------------------------------------------------------------------------

export interface Conversation {
  id: string;
  coachId: string;
  waId: string;
  studentId: string | null;
  name: string;
  lastInboundAt: string | null;
  escalatedAt: string | null;
  pending: { sessionTypeId: string; centerId: string; startsAt: string; lessonId?: string } | null;
}

const convOut = (r: Record<string, unknown>): Conversation => ({
  id: r.id as string,
  coachId: r.coachId as string,
  waId: r.waId as string,
  studentId: (r.studentId as string | null) ?? null,
  name: (r.name as string) ?? "",
  lastInboundAt: r.lastInboundAt ? iso(r.lastInboundAt) : null,
  escalatedAt: r.escalatedAt ? iso(r.escalatedAt) : null,
  pending: (r.pending as Conversation["pending"]) ?? null,
});

/** Finds the student by phone among the coach's students. */
async function matchStudent(tx: Tx, coachId: string, waId: string): Promise<string | null> {
  const last9 = digits(waId).slice(-9);
  if (last9.length < 8) return null;
  const [s] = await tx`
    select s.id from students s join coach_students cs on cs.student_id = s.id and cs.coach_id = ${coachId}
    where right(regexp_replace(coalesce(s.phone, ''), '\\D', '', 'g'), 9) = ${last9}
    order by s.created_at limit 1`;
  return (s?.id as string | undefined) ?? null;
}

export async function ensureConversation(deps: Deps, coachId: string, waId: string, name = ""): Promise<Conversation> {
  return asSystem(deps.sql, async (tx) => {
    const studentId = await matchStudent(tx, coachId, waId);
    const [row] = await tx`
      insert into wa_conversations (coach_id, wa_id, student_id, name)
      values (${coachId}, ${waNumber(waId)}, ${studentId}, ${name})
      on conflict (coach_id, wa_id) do update set
        student_id = coalesce(wa_conversations.student_id, excluded.student_id),
        name = case when excluded.name <> '' then excluded.name else wa_conversations.name end
      returning *`;
    return convOut(row!);
  });
}

export async function loadConversation(deps: Deps, id: string): Promise<Conversation | null> {
  const [row] = await deps.sql`select * from wa_conversations where id = ${id}`;
  return row ? convOut(row) : null;
}

export function windowOpen(conv: Pick<Conversation, "lastInboundAt">, now = Date.now()): boolean {
  return Boolean(conv.lastInboundAt && now - Date.parse(conv.lastInboundAt) < WINDOW_MS);
}

const kindOf = (c: OutboundContent): string => (c.type === "text" ? "text" : c.type);
const textOf = (c: OutboundContent): string =>
  c.type === "template" ? `[${c.name}] ${c.params.join(" · ")}` : c.type === "audio" ? "" : c.text;

/**
 * Sends (or stores as a draft) a message in a private conversation. Free-form messages only inside
 * the 24 h window; outside it, only approved templates (Meta's rule).
 */
export async function sendInConversation(
  deps: Deps,
  account: WaAccount,
  conv: Conversation,
  content: OutboundContent,
  opts: { author?: "agent" | "coach" | "system"; draft?: boolean; viaVoice?: boolean; spokenText?: string } = {},
): Promise<{ id: string; status: string }> {
  const text = opts.spokenText ?? textOf(content);
  const payload = content.type === "list" ? { button: content.button, rows: content.rows } : content.type === "buttons" ? { buttons: content.buttons } : content.type === "template" ? { name: content.name, params: content.params } : null;
  if (opts.draft) {
    const [row] = await deps.sql`
      insert into wa_messages (coach_id, conversation_id, direction, kind, text, payload, status, author, via_voice)
      values (${conv.coachId}, ${conv.id}, 'out', ${kindOf(content)}, ${text}, ${payload ? deps.sql.json(payload as never) : null}, 'draft', ${opts.author ?? "agent"}, ${opts.viaVoice ?? false})
      returning id`;
    return { id: row!.id as string, status: "draft" };
  }
  if (content.type !== "template" && !windowOpen(conv)) {
    throw new HTTPException(409, { message: "Plus de 24 h sans message de l'élève : WhatsApp n'autorise que les modèles validés." });
  }
  let providerId: string | null = null;
  let status = "sent";
  try {
    providerId = (await deps.messaging.send({ phoneNumberId: account.phoneNumberId, accessToken: account.accessToken, to: conv.waId }, content)).id;
  } catch (err) {
    console.error("whatsapp send failed", err);
    status = "failed";
  }
  const [row] = await deps.sql`
    insert into wa_messages (coach_id, conversation_id, direction, kind, text, payload, status, author, provider_id, via_voice)
    values (${conv.coachId}, ${conv.id}, 'out', ${kindOf(content)}, ${text}, ${payload ? deps.sql.json(payload as never) : null}, ${status},
            ${opts.author ?? "agent"}, ${providerId}, ${opts.viaVoice ?? false})
    returning id`;
  await deps.sql`update wa_conversations set last_message_at = now() where id = ${conv.id}`;
  return { id: row!.id as string, status };
}

/** Template message outside a conversation (reminders), deduplicated like emails. */
export async function sendTemplate(
  deps: Deps,
  coachId: string,
  phone: string,
  template: { name: string; params: string[] },
  dedupeKey: string,
): Promise<boolean> {
  const account = await accountOf(deps, coachId);
  if (!account || digits(phone).length < 8) return false;
  const [row] = await deps.sql`
    insert into outbound_messages (coach_id, channel, kind, dedupe_key, recipient, body)
    values (${coachId}, 'whatsapp', ${template.name}, ${dedupeKey}, ${waNumber(phone)}, ${template.params.join(" · ")})
    on conflict (dedupe_key) do nothing returning id`;
  if (!row) return false;
  try {
    const conv = await ensureConversation(deps, coachId, phone);
    await sendInConversation(deps, account, conv, { type: "template", name: template.name, language: "fr", params: template.params }, { author: "system" });
  } catch (err) {
    await deps.sql`update outbound_messages set status = 'failed', error = ${String(err).slice(0, 500)} where id = ${row.id as string}`;
  }
  return true;
}

/** Email to the coach (push notifications come with the store apps). */
export async function alertCoach(deps: Deps, coachId: string, subject: string, text: string, dedupeKey: string) {
  const to = await coachEmail(deps, coachId);
  if (to) await sendEmail(deps, { coachId, kind: "coach_alert", to, subject, text, dedupeKey });
}

// ---------------------------------------------------------------------------
// Style: history import (export files, coexistence sync) and live learning
// ---------------------------------------------------------------------------

export async function styleOf(deps: Deps, coachId: string): Promise<StyleProfile> {
  const [c] = await deps.sql`select style_profile from coaches where id = ${coachId}`;
  return { ...DEFAULT_STYLE, ...((c?.styleProfile as Partial<StyleProfile> | null) ?? {}) };
}

/**
 * Learns from a batch of history. Raw lines are not stored here (exports): only the question → answer
 * pairs and the profile. Coexistence history is kept in history_messages until the retention delay.
 */
export async function learnFromHistory(
  deps: Deps,
  coachId: string,
  lines: { author: string; text: string; at: string; fromCoach: boolean }[],
  source: "import" | "coexistence",
): Promise<{ messages: number; pairs: number; profile: StyleProfile }> {
  const [coach] = await deps.sql`select timezone, style_profile from coaches where id = ${coachId}`;
  const pairs = buildPairs(lines, (a) => lines.find((l) => l.author === a)?.fromCoach ?? false);
  const coachLines = lines.filter((l) => l.fromCoach);
  const previous = (coach?.styleProfile as StyleProfile | null) ?? null;
  const fresh = analyzeStyle(coachLines, pairs, (coach?.timezone as string) ?? "Europe/Paris");
  // Keep what the coach edited by hand and FAQ answers learnt before.
  const profile: StyleProfile =
    previous && previous.sampleSize > fresh.sampleSize
      ? { ...previous, faq: { ...fresh.faq, ...previous.faq }, sampleSize: previous.sampleSize + fresh.sampleSize }
      : { ...fresh, notes: previous?.notes ?? "", faq: { ...fresh.faq, ...(previous?.faq ?? {}) }, sampleSize: fresh.sampleSize + (previous?.sampleSize ?? 0) };
  await asSystem(deps.sql, async (tx) => {
    await tx`update coaches set style_profile = ${tx.json(profile as never)} where id = ${coachId}`;
    for (const p of pairs.slice(0, 500)) {
      await tx`insert into style_examples (coach_id, question, answer, source) values (${coachId}, ${p.question}, ${p.answer}, ${source})`;
    }
    await tx`insert into history_imports (coach_id, source, messages, pairs, consent_at) values (${coachId}, ${source}, ${lines.length}, ${pairs.length}, now())`;
  });
  return { messages: lines.length, pairs: pairs.length, profile };
}

/** The coach answered (or corrected a draft) himself: that's a new example of his style. */
export async function learnLive(deps: Deps, conv: Conversation, answer: string) {
  const [q] = await deps.sql`
    select text from wa_messages where conversation_id = ${conv.id} and direction = 'in' and text <> ''
    order by created_at desc limit 1`;
  if (!q || !answer.trim()) return;
  await deps.sql`
    insert into style_examples (coach_id, question, answer, source) values (${conv.coachId}, ${q.text as string}, ${answer.trim()}, 'live')`;
}

// ---------------------------------------------------------------------------
// Webhook entry point
// ---------------------------------------------------------------------------

export type InboundHandler = (account: WaAccount, msg: InboundMessage) => Promise<void>;

export async function processWebhook(deps: Deps, batch: WebhookBatch, onMessage: InboundHandler): Promise<void> {
  for (const m of batch.messages) {
    const account = await accountByPhoneNumberId(deps, m.phoneNumberId);
    if (account) await onMessage(account, m);
  }
  if (batch.history.length) await ingestHistory(deps, batch);
  for (const e of batch.echoes) {
    const account = await accountByPhoneNumberId(deps, e.phoneNumberId);
    if (!account) continue;
    const conv = await ensureConversation(deps, account.coachId, e.to);
    await deps.sql`
      insert into wa_messages (coach_id, conversation_id, direction, kind, text, status, author)
      values (${account.coachId}, ${conv.id}, 'out', 'text', ${e.text}, 'sent', 'coach')`;
    // He answered from his phone: drop the pending draft, learn from his words.
    await deps.sql`update wa_messages set status = 'rejected', original_text = text where conversation_id = ${conv.id} and status = 'draft'`;
    await learnLive(deps, conv, e.text);
  }
  for (const g of batch.groups) {
    if (g.inviteLink) await deps.sql`update wa_groups set invite_link = ${g.inviteLink} where group_id = ${g.groupId}`;
  }
}

async function ingestHistory(deps: Deps, batch: WebhookBatch) {
  // History events carry no phone_number_id per message: route by the business number in "from"/thread.
  const rows = await deps.sql`
    select coach_id, external_id, metadata from integrations where provider = 'whatsapp' and status = 'connected' and (metadata->>'coexistence')::boolean`;
  for (const r of rows) {
    const business = digits((r.metadata as { displayPhone?: string }).displayPhone);
    const mine = batch.history.filter((h) => samePhone(h.from, business) || !samePhone(h.threadId, business));
    if (!mine.length) continue;
    const coachId = r.coachId as string;
    const lines = mine.map((h) => ({
      author: samePhone(h.from, business) ? "coach" : h.threadId,
      text: h.text,
      at: new Date(Number(h.timestamp) * 1000).toISOString(),
      fromCoach: samePhone(h.from, business),
    }));
    await asSystem(deps.sql, async (tx) => {
      for (const l of lines) {
        await tx`insert into history_messages (coach_id, thread, from_coach, text, at) values (${coachId}, ${l.fromCoach ? "coach" : l.author}, ${l.fromCoach}, ${l.text}, ${l.at})`;
      }
    });
    // Analyse thread by thread so pairs never mix two students.
    const byThread = new Map<string, typeof lines>();
    for (const h of mine) {
      const list = byThread.get(h.threadId) ?? [];
      list.push(lines[mine.indexOf(h)]!);
      byThread.set(h.threadId, list);
    }
    const ordered = [...byThread.values()].flatMap((l) => l.sort((a, b) => a.at.localeCompare(b.at)));
    await learnFromHistory(deps, coachId, ordered, "coexistence");
    await patchAccountMeta(deps, coachId, { historyReceivedAt: new Date().toISOString() });
  }
}
