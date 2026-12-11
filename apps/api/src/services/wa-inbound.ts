import type { InboundMessage, OutboundContent } from "@padelcoach/integrations";
import { DateTime } from "luxon";
import type { Card } from "../ai/context.js";
import { cancelAction, executeAction, runChat } from "../ai/engine.js";
import { type FetchApp, internalApiFor } from "../ai/internal.js";
import { type AgentPersona, parseOpeningRowId, runStudentAgent } from "../ai/student-agent.js";
import type { Deps } from "../context.js";
import { asSystem } from "../db.js";
import { createPublicBooking } from "./booking.js";
import {
  type Conversation,
  type WaAccount,
  alertCoach,
  ensureConversation,
  loadConversation,
  patchAccountMeta,
  samePhone,
  sendInConversation,
} from "./whatsapp.js";

/** Picks the custom agent for WhatsApp (phase 7), if the coach made one. */
export type PersonaResolver = (coachId: string, channel: "whatsapp") => Promise<AgentPersona | undefined>;

export interface InboundOptions {
  getApp: () => FetchApp;
  persona?: PersonaResolver;
  now?: Date;
}

async function textOfInbound(deps: Deps, account: WaAccount, msg: InboundMessage): Promise<{ text: string; viaVoice: boolean }> {
  if (msg.kind === "text") return { text: msg.text, viaVoice: false };
  if (msg.kind === "reply") return { text: msg.title, viaVoice: false };
  try {
    const audio = await deps.messaging.downloadMedia(account.accessToken, msg.mediaId);
    return { text: await deps.speech.transcribe(audio), viaVoice: true };
  } catch (err) {
    console.error("voice note transcription failed", err);
    return { text: "", viaVoice: true };
  }
}

/** One message from WhatsApp (webhook or sandbox). Idempotent on the provider message id. */
export async function handleInbound(deps: Deps, account: WaAccount, msg: InboundMessage, opts: InboundOptions): Promise<void> {
  const [coach] = await deps.sql`
    select wa_owner_phone, wa_reply_mode, wa_voice_reply, wa_voice_id, timezone from coaches where id = ${account.coachId}`;
  if (!coach) return;
  const { text, viaVoice } = await textOfInbound(deps, account, msg);

  // The coach talking to his own assistant number: drive the coach chat.
  if (coach.waOwnerPhone && samePhone(msg.from, coach.waOwnerPhone as string)) {
    await coachCommand(deps, account, msg, text, viaVoice, opts);
    return;
  }

  let conv = await ensureConversation(deps, account.coachId, msg.from, msg.name ?? "");
  const [stored] = await deps.sql`
    insert into wa_messages (coach_id, conversation_id, direction, kind, text, payload, status, author, provider_id, via_voice)
    values (${account.coachId}, ${conv.id}, 'in', ${msg.kind}, ${text}, ${msg.kind === "reply" ? deps.sql.json({ id: msg.replyId }) : null},
            'received', 'student', ${msg.id}, ${viaVoice})
    on conflict (coach_id, provider_id) where provider_id is not null and direction = 'in' do nothing
    returning id`;
  if (!stored) return; // webhook retry
  await deps.sql`
    update wa_conversations set last_inbound_at = now(), last_message_at = now(), unread = unread + 1 where id = ${conv.id}`;
  conv = (await loadConversation(deps, conv.id))!;

  const reply = async (content: OutboundContent, o: { draft?: boolean; spoken?: string } = {}) => {
    const voice = coach.waVoiceReply === "always" || (coach.waVoiceReply === "when_voice" && viaVoice);
    if (!o.draft && voice && (content.type === "text" || content.type === "list") && content.text) {
      const audio = await deps.speech.synthesize(content.text, coach.waVoiceId as string | null);
      await sendInConversation(deps, account, conv, { type: "audio", audio }, { viaVoice: true, spokenText: content.text });
      if (content.type === "list") await sendInConversation(deps, account, conv, { ...content, text: "👇" });
      return;
    }
    await sendInConversation(deps, account, conv, content, { draft: o.draft, viaVoice: voice });
  };

  // 1. Tapped a slot in a list: book it (no model needed).
  if (msg.kind === "reply" && msg.replyId.startsWith("book:")) {
    const pick = parseOpeningRowId(msg.replyId);
    if (pick) await bookPick(deps, account, conv, pick, reply, opts.now);
    return;
  }

  // 2. We were waiting for the student's name to finish a booking.
  if (conv.pending && !conv.studentId && msg.kind === "text") {
    const pending = conv.pending;
    const parts = text.trim().replace(/[.!]+$/, "").split(/\s+/);
    if (parts.length >= 2 && parts.length <= 5 && parts.every((p) => /^[\p{L}'-]+$/u.test(p))) {
      const studentId = await asSystem(deps.sql, async (tx) => {
        const [s] = await tx`
          insert into students (first_name, last_name, phone) values (${parts[0]!}, ${parts.slice(1).join(" ")}, ${`+${conv.waId}`}) returning id`;
        await tx`insert into coach_students (coach_id, student_id, whatsapp_consent_at) values (${account.coachId}, ${s!.id as string}, now()) on conflict do nothing`;
        await tx`update wa_conversations set student_id = ${s!.id as string}, name = ${parts.join(" ")} where id = ${conv.id}`;
        return s!.id as string;
      });
      conv = { ...conv, studentId };
      await bookPick(deps, account, conv, pending, reply, opts.now);
      return;
    }
  }

  // 3. Escalated: the coach takes over, the agent stays quiet.
  if (conv.escalatedAt) {
    await alertCoach(deps, account.coachId, `WhatsApp : nouveau message de ${conv.name || conv.waId}`, text, `wa_escalated:${stored.id as string}`);
    return;
  }

  // 4. The agent answers (or drafts, in learning mode).
  const persona = await opts.persona?.(account.coachId, "whatsapp");
  const out = await runStudentAgent(deps, conv, text, { viaVoice, persona, now: opts.now });
  if (out.escalate) {
    await deps.sql`update wa_conversations set escalated_at = now(), escalation_reason = ${out.escalate} where id = ${conv.id}`;
    await alertCoach(
      deps,
      account.coachId,
      `WhatsApp : ${conv.name || conv.waId} a besoin de toi`,
      `Raison : ${out.escalate}\n\nMessage : ${text}\n\nRéponds depuis l'app (WhatsApp → Conversations).`,
      `wa_escalate:${stored.id as string}`,
    );
  }
  const draft = coach.waReplyMode !== "auto";
  if (out.text || out.list) {
    const content: OutboundContent = out.list
      ? { type: "list", text: out.text || "Voici mes créneaux libres 👇", button: out.list.button, rows: out.list.rows }
      : { type: "text", text: out.text };
    await reply(content, { draft });
    if (draft) {
      await alertCoach(deps, account.coachId, "WhatsApp : une réponse attend ta validation", `${conv.name || conv.waId} : « ${text} »\n\nBrouillon : « ${out.text} »`, `wa_draft:${stored.id as string}`);
    }
  }
}

type Pick = { sessionTypeId: string; centerId: string; startsAt: string; lessonId?: string };

async function bookPick(
  deps: Deps,
  account: WaAccount,
  conv: Conversation,
  pick: Pick,
  reply: (c: OutboundContent) => Promise<void>,
  now = new Date(),
) {
  const [coach] = await deps.sql`select slug, timezone from coaches where id = ${account.coachId}`;
  if (!conv.studentId) {
    await deps.sql`update wa_conversations set pending = ${deps.sql.json(pick)} where id = ${conv.id}`;
    await reply({ type: "text", text: "Super ! Pour réserver, donne-moi ton prénom et ton nom 🙂" });
    return;
  }
  try {
    const res = await createPublicBooking(
      deps,
      coach!.slug as string,
      {
        sessionTypeId: pick.sessionTypeId,
        centerId: pick.centerId,
        startsAt: pick.startsAt,
        lessonId: pick.lessonId,
        student: { firstName: "-", lastName: "-", email: "", phone: "" },
        consent: true,
        whatsappConsent: true,
      },
      `wa-${conv.id.slice(0, 8)}-${Date.parse(pick.startsAt)}`,
      now,
      { source: "whatsapp", studentId: conv.studentId },
    );
    await deps.sql`update wa_conversations set pending = null where id = ${conv.id}`;
    const [d] = await deps.sql`
      select ce.name as center from centers ce where ce.id = ${pick.centerId}`;
    const when = DateTime.fromISO(pick.startsAt, { zone: coach!.timezone as string }).setLocale("fr").toFormat("cccc d LLLL 'à' HH'h'mm");
    const base = `C'est réservé ✅ ${when} à ${d?.center as string}.`;
    await reply({
      type: "text",
      text: res.checkoutUrl ? `${base}\nPour confirmer, règle le cours ici : ${res.checkoutUrl}` : `${base} À très vite 🎾`,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erreur";
    await reply({ type: "text", text: `Oups, ${message.charAt(0).toLowerCase()}${message.slice(1)}. Redemande-moi les créneaux libres 🙂` });
  }
}

/** "Bloque-moi samedi matin": the coach's chat, by WhatsApp. Actions still need a "oui". */
async function coachCommand(deps: Deps, account: WaAccount, msg: InboundMessage, text: string, viaVoice: boolean, opts: InboundOptions) {
  const conv = await ensureConversation(deps, account.coachId, msg.from, "Moi (coach)");
  await deps.sql`update wa_conversations set last_inbound_at = now(), last_message_at = now() where id = ${conv.id}`;
  const fresh = (await loadConversation(deps, conv.id))!;
  const send = (t: string) => sendInConversation(deps, account, fresh, { type: "text", text: t }, { author: "agent" });
  const who = { userId: account.ownerId, coachId: account.coachId };
  const api = internalApiFor(opts.getApp(), deps, who.userId, who.coachId);
  const pending = (account.metadata.pendingActions as string[] | undefined) ?? [];
  const yes = /^\s*(oui|ok|valide|vas-y|go|yes)\b/i.test(text);
  const no = /^\s*(non|annule|stop|no)\b/i.test(text);
  if (pending.length && (yes || no)) {
    const done: string[] = [];
    for (const id of pending) {
      try {
        const card = yes ? await executeAction(deps, api, who, id) : await cancelAction(deps, who, id);
        if (card.type === "action") done.push(card.summary);
      } catch (err) {
        done.push(err instanceof Error ? err.message : "Erreur");
      }
    }
    await patchAccountMeta(deps, account.coachId, { pendingActions: [] });
    await send(yes ? `C'est fait ✅ ${done.join(" · ")}` : "OK, j'annule.");
    return;
  }
  try {
    const out = await runChat(deps, deps.llm, api, who, {
      conversationId: (account.metadata.coachConversationId as string | undefined) ?? null,
      text,
      viaVoice,
    });
    const proposed = out.message.cards.filter((c): c is Extract<Card, { type: "action" }> => c.type === "action" && c.status === "proposed");
    await patchAccountMeta(deps, account.coachId, { coachConversationId: out.conversationId, pendingActions: proposed.map((c) => c.actionId) });
    const lines = [out.message.text];
    if (proposed.length) lines.push(`${proposed.map((c) => `• ${c.summary}`).join("\n")}\nRéponds *oui* pour valider ou *non* pour annuler.`);
    await send(lines.filter(Boolean).join("\n\n"));
  } catch (err) {
    await send(err instanceof Error ? err.message : "Je n'ai pas pu traiter ta demande.");
  }
}
