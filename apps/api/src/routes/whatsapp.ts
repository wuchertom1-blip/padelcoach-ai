import { DEFAULT_STYLE, type StyleProfile, chatAuthors, describeStyle, parseChatExport } from "@padelcoach/core";
import { type InboundMessage, parseWebhook } from "@padelcoach/integrations";
import { strFromU8, unzipSync } from "fflate";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { type AppEnv, type Ctx, type Deps, audit, body, notFound, userDb } from "../context.js";
import { iso } from "../db.js";
import { announcementText, sendBroadcast } from "../services/broadcasts.js";
import { type InboundOptions, handleInbound } from "../services/wa-inbound.js";
import {
  accountOf,
  digits,
  learnFromHistory,
  learnLive,
  loadConversation,
  patchAccountMeta,
  processWebhook,
  saveAccount,
  sendInConversation,
  styleOf,
  windowOpen,
} from "../services/whatsapp.js";

/** Templates to submit in Meta's WhatsApp Manager (category utility, language fr). Body params in order. */
export const WA_TEMPLATES = [
  { name: "rappel_cours", body: "Rappel 🎾 : ton cours {{1}} est {{2}} à {{3}}. À tout à l'heure !", params: ["séance", "quand", "centre"] },
  { name: "confirmation_reservation", body: "C'est réservé ✅ {{1}} le {{2}} à {{3}}. Pour gérer ta réservation : {{4}}", params: ["séance", "quand", "centre", "lien"] },
  { name: "relance_paiement", body: "Petit rappel : le cours du {{1}} ({{2}}) n'est pas encore réglé. Tu peux payer ici : {{3}}", params: ["date", "montant", "lien"] },
  { name: "compte_rendu_cours", body: "Ton coach a laissé un retour sur ton cours du {{1}} : {{2}}", params: ["date", "lien"] },
  { name: "demande_terrain", body: "Bonjour, {{1}} souhaite réserver un terrain {{2}}. Une fois réservé, confirmez en un clic : {{3}}", params: ["coach", "quand", "lien"] },
  { name: "message_du_coach", body: "Message de {{1}} : {{2}}", params: ["coach", "message"] },
  { name: "place_liberee", body: "Une place s'est libérée {{1}} 🎾 Réserve vite : {{2}}", params: ["quand", "lien"] },
] as const;

const connectSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("sandbox") }),
  /** Embedded Signup: code + ids sent by Meta's popup to the web page. */
  z.object({
    mode: z.literal("embedded"),
    code: z.string().min(4).max(2000),
    phoneNumberId: z.string().regex(/^\d{5,30}$/),
    wabaId: z.string().regex(/^\d{5,30}$/),
    displayPhone: z.string().max(30).default(""),
    coexistence: z.boolean().default(true),
  }),
  /** Fallback: system user token from a BSP or Meta Business settings. */
  z.object({
    mode: z.literal("token"),
    accessToken: z.string().min(20).max(1000),
    phoneNumberId: z.string().regex(/^\d{5,30}$/),
    wabaId: z.string().regex(/^\d{5,30}$/).nullable().default(null),
    displayPhone: z.string().max(30).default(""),
  }),
]);

const settingsSchema = z.object({
  replyMode: z.enum(["draft", "auto"]).optional(),
  voiceReply: z.enum(["never", "always", "when_voice"]).optional(),
  ownerPhone: z.string().trim().regex(/^\+?[0-9 .-]{8,20}$/).nullable().optional(),
  autoThreshold: z.number().min(0.5).max(1).optional(),
  historyRetentionDays: z.number().int().min(0).max(90).optional(),
  voiceId: z.string().trim().max(60).nullable().optional(),
  voiceCloneConsent: z.boolean().optional(),
});

const importSchema = z.object({
  /** Content of the .txt export, or base64 of the .zip. */
  text: z.string().max(20_000_000).optional(),
  zipBase64: z.string().max(30_000_000).optional(),
  /** Name of the coach in the export (to tell his messages apart). */
  coachName: z.string().trim().min(1).max(60).optional(),
  /** GDPR: the coach informed his students. */
  consent: z.literal(true, { message: "Confirme que tes élèves sont informés" }),
});

const styleSchema = z.object({
  address: z.enum(["tu", "vous"]).optional(),
  emojis: z.array(z.string().max(8)).max(8).optional(),
  greetings: z.array(z.string().max(40)).max(4).optional(),
  signoffs: z.array(z.string().max(40)).max(4).optional(),
  notes: z.string().max(2000).optional(),
  faq: z.record(z.string(), z.string().max(600)).optional(),
});

const ruleSchema = z.object({
  channel: z.enum(["whatsapp_group", "instagram_story", "instagram_post"]).default("whatsapp_group"),
  waGroupId: z.string().uuid().nullable().default(null),
  centerId: z.string().uuid().nullable().default(null),
  sessionTypeId: z.string().uuid().nullable().default(null),
  weekday: z.number().int().min(1).max(7),
  time: z.string().regex(/^\d{2}:\d{2}$/),
  horizonDays: z.number().int().min(1).max(14).default(7),
  requireApproval: z.boolean().default(true),
  skipIfEmpty: z.boolean().default(true),
  followupWeekday: z.number().int().min(1).max(7).nullable().default(null),
  enabled: z.boolean().default(true),
});

const sandboxSchema = z.object({
  from: z.string().regex(/^\+?\d{8,15}$/),
  name: z.string().max(60).default(""),
  text: z.string().max(4000).default(""),
  replyId: z.string().max(200).optional(),
  replyTitle: z.string().max(100).optional(),
  voice: z.boolean().default(false),
});

const ruleOut = (r: Record<string, unknown>) => ({ ...r, time: String(r.time).slice(0, 5), createdAt: iso(r.createdAt) });

export function whatsappRoutes(deps: Deps, inbound: InboundOptions) {
  const r = new Hono<AppEnv>();
  const coachId = (c: Ctx) => c.get("coachId");

  r.get("/whatsapp", async (c) => {
    const account = await accountOf(deps, coachId(c));
    const [coach] = await userDb(deps, c, (tx) => tx`
      select wa_reply_mode, wa_voice_reply, wa_owner_phone, wa_auto_threshold, history_retention_days, wa_voice_id,
             wa_voice_clone_consent_at from coaches where id = ${coachId(c)}`);
    const [stats] = await deps.sql`
      select count(*) filter (where status = 'sent')::int as accepted,
             count(*) filter (where status = 'edited')::int as edited,
             count(*) filter (where status = 'rejected')::int as rejected,
             count(*) filter (where status = 'draft')::int as pending
      from (select status from wa_messages
            where coach_id = ${coachId(c)} and direction = 'out' and author = 'agent' and (status = 'draft' or original_text is not null)
            order by created_at desc limit 100) m`;
    const decided = (stats!.accepted as number) + (stats!.edited as number) + (stats!.rejected as number);
    const rate = decided ? (stats!.accepted as number) / decided : null;
    const [esc] = await deps.sql`select count(*)::int as n from wa_conversations where coach_id = ${coachId(c)} and escalated_at is not null`;
    return c.json({
      connected: Boolean(account),
      sandbox: deps.messaging.id === "fake",
      displayPhone: account?.displayPhone ?? null,
      coexistence: Boolean(account?.metadata.coexistence),
      historyRequestedAt: (account?.metadata.historyRequestedAt as string | undefined) ?? null,
      embeddedSignup: deps.env.META_APP_ID && deps.env.META_SIGNUP_CONFIG_ID ? { appId: deps.env.META_APP_ID, configId: deps.env.META_SIGNUP_CONFIG_ID, version: deps.env.META_GRAPH_VERSION } : null,
      settings: {
        replyMode: coach!.waReplyMode,
        voiceReply: coach!.waVoiceReply,
        ownerPhone: coach!.waOwnerPhone,
        autoThreshold: Number(coach!.waAutoThreshold),
        historyRetentionDays: coach!.historyRetentionDays,
        voiceId: coach!.waVoiceId,
        voiceCloneConsent: Boolean(coach!.waVoiceCloneConsentAt),
      },
      learning: {
        decided,
        pending: stats!.pending,
        validationRate: rate,
        suggestAuto: coach!.waReplyMode === "draft" && decided >= 20 && rate !== null && rate >= Number(coach!.waAutoThreshold),
      },
      escalated: esc!.n,
    });
  });

  r.post("/whatsapp/connect", async (c) => {
    const input = await body(c, connectSchema);
    if (input.mode === "sandbox") {
      if (deps.messaging.id !== "fake") throw new HTTPException(400, { message: "Le bac à sable n'est pas disponible sur ce serveur" });
      const fake = `1${coachId(c).replace(/\D/g, "").slice(0, 14).padEnd(14, "0")}`;
      await saveAccount(deps, coachId(c), { phoneNumberId: fake, accessToken: "sandbox", displayPhone: "+33 6 00 00 00 00", sandbox: true, coexistence: true });
    } else if (input.mode === "embedded") {
      if (!deps.env.META_APP_ID) throw new HTTPException(400, { message: "META_APP_ID manquant sur le serveur" });
      const token = await deps.messaging.exchangeCode(deps.env.META_APP_ID, input.code);
      await deps.messaging.subscribeApp(token, input.wabaId);
      await saveAccount(deps, coachId(c), { ...input, accessToken: token });
    } else {
      if (input.wabaId) await deps.messaging.subscribeApp(input.accessToken, input.wabaId);
      await saveAccount(deps, coachId(c), { ...input, coexistence: false });
    }
    // Coexistence: Meta only shares the WhatsApp Business app history if asked soon after connection.
    const account = (await accountOf(deps, coachId(c)))!;
    if (account.metadata.coexistence) {
      try {
        await deps.messaging.requestHistorySync(account);
        await patchAccountMeta(deps, coachId(c), { historyRequestedAt: new Date().toISOString() });
      } catch (err) {
        console.error("history sync request failed", err);
      }
    }
    await userDb(deps, c, (tx) => audit(tx, { coachId: coachId(c), userId: c.get("userId"), action: "connect", entity: "integration", entityId: "whatsapp" }));
    return c.json({ connected: true, displayPhone: account.displayPhone }, 201);
  });

  r.delete("/whatsapp/connect", async (c) => {
    await deps.sql`
      update integrations set status = 'revoked', encrypted_tokens = null, updated_at = now()
      where coach_id = ${coachId(c)} and provider = 'whatsapp'`;
    await userDb(deps, c, (tx) => audit(tx, { coachId: coachId(c), userId: c.get("userId"), action: "disconnect", entity: "integration", entityId: "whatsapp" }));
    return c.body(null, 204);
  });

  r.patch("/whatsapp/settings", async (c) => {
    const s = await body(c, settingsSchema);
    await userDb(deps, c, (tx) => tx`
      update coaches set
        wa_reply_mode = coalesce(${s.replyMode ?? null}, wa_reply_mode),
        wa_voice_reply = coalesce(${s.voiceReply ?? null}, wa_voice_reply),
        wa_owner_phone = case when ${s.ownerPhone !== undefined} then ${s.ownerPhone ? digits(s.ownerPhone) : null} else wa_owner_phone end,
        wa_auto_threshold = coalesce(${s.autoThreshold ?? null}, wa_auto_threshold),
        history_retention_days = coalesce(${s.historyRetentionDays ?? null}, history_retention_days),
        wa_voice_id = case when ${s.voiceId !== undefined} then ${s.voiceId ?? null} else wa_voice_id end,
        wa_voice_clone_consent_at = case when ${s.voiceCloneConsent === undefined} then wa_voice_clone_consent_at
                                         when ${s.voiceCloneConsent ?? false} then coalesce(wa_voice_clone_consent_at, now()) else null end
      where id = ${coachId(c)}`);
    return c.json({ ok: true });
  });

  r.get("/whatsapp/templates", (c) => c.json(WA_TEMPLATES));

  // ---- Conversations

  r.get("/whatsapp/conversations", async (c) => {
    const rows = await userDb(deps, c, (tx) => tx`
      select * from (
        select wc.id, wc.wa_id, wc.name, wc.student_id, wc.last_message_at, wc.last_inbound_at, wc.escalated_at, wc.escalation_reason, wc.unread,
               s.first_name, s.last_name,
               (select text from wa_messages m where m.conversation_id = wc.id order by m.created_at desc limit 1) as last_text,
               (select count(*)::int from wa_messages m where m.conversation_id = wc.id and m.status = 'draft') as drafts
        from wa_conversations wc left join students s on s.id = wc.student_id
        where wc.coach_id = ${coachId(c)}
      ) x order by x.escalated_at is null, x.drafts = 0, x.last_message_at desc limit 100`);
    return c.json(
      rows.map((r) => ({
        id: r.id,
        waId: r.waId,
        name: r.firstName ? `${r.firstName as string} ${(r.lastName as string) ?? ""}`.trim() : (r.name as string) || `+${r.waId as string}`,
        studentId: r.studentId,
        lastText: r.lastText ?? "",
        lastMessageAt: iso(r.lastMessageAt),
        windowOpen: windowOpen({ lastInboundAt: r.lastInboundAt ? iso(r.lastInboundAt) : null }),
        escalated: r.escalatedAt ? { at: iso(r.escalatedAt), reason: r.escalationReason } : null,
        unread: r.unread,
        drafts: r.drafts,
      })),
    );
  });

  r.get("/whatsapp/conversations/:id", async (c) => {
    const conv = await userDb(deps, c, async (tx) => {
      const [x] = await tx`select * from wa_conversations where id = ${c.req.param("id")} and coach_id = ${coachId(c)}`;
      if (!x) return null;
      await tx`update wa_conversations set unread = 0 where id = ${x.id as string}`;
      const messages = await tx`
        select id, direction, kind, text, payload, status, author, via_voice, original_text, created_at
        from wa_messages where conversation_id = ${x.id as string} order by created_at limit 300`;
      return { x, messages };
    });
    if (!conv) notFound("Conversation");
    const { x, messages } = conv;
    return c.json({
      id: x.id,
      waId: x.waId,
      name: (x.name as string) || `+${x.waId as string}`,
      studentId: x.studentId,
      windowOpen: windowOpen({ lastInboundAt: x.lastInboundAt ? iso(x.lastInboundAt) : null }),
      escalated: x.escalatedAt ? { at: iso(x.escalatedAt), reason: x.escalationReason } : null,
      messages: messages.map((m) => ({ ...m, createdAt: iso(m.createdAt) })),
    });
  });

  const myConversation = async (c: Ctx, id: string) => {
    const conv = await loadConversation(deps, id);
    if (!conv || conv.coachId !== coachId(c)) notFound("Conversation");
    return conv;
  };

  /** The coach writes himself (also ends an escalation and teaches the agent). */
  r.post("/whatsapp/conversations/:id/messages", async (c) => {
    const { text } = await body(c, z.object({ text: z.string().trim().min(1).max(4000) }));
    const conv = await myConversation(c, c.req.param("id"));
    const account = await accountOf(deps, coachId(c));
    if (!account) throw new HTTPException(400, { message: "WhatsApp n'est pas connecté" });
    const sent = await sendInConversation(deps, account, conv, { type: "text", text }, { author: "coach" });
    await deps.sql`update wa_messages set status = 'rejected', original_text = text where conversation_id = ${conv.id} and status = 'draft'`;
    await deps.sql`update wa_conversations set escalated_at = null, escalation_reason = null where id = ${conv.id}`;
    await learnLive(deps, conv, text);
    return c.json(sent, 201);
  });

  r.post("/whatsapp/conversations/:id/resolve", async (c) => {
    const conv = await myConversation(c, c.req.param("id"));
    await deps.sql`update wa_conversations set escalated_at = null, escalation_reason = null where id = ${conv.id}`;
    return c.json({ ok: true });
  });

  /** Learning mode: send the agent's draft as is, or corrected. */
  r.post("/whatsapp/messages/:id/approve", async (c) => {
    const { text } = await body(c, z.object({ text: z.string().trim().min(1).max(4000).optional() }));
    const [draft] = await deps.sql`
      update wa_messages set status = 'sent' where id = ${c.req.param("id")} and coach_id = ${coachId(c)} and status = 'draft'
      returning *`;
    if (!draft) throw new HTTPException(409, { message: "Ce brouillon a déjà été traité" });
    const conv = (await loadConversation(deps, draft.conversationId as string))!;
    const account = await accountOf(deps, coachId(c));
    if (!account) throw new HTTPException(400, { message: "WhatsApp n'est pas connecté" });
    const edited = text !== undefined && text !== draft.text;
    const finalText = text ?? (draft.text as string);
    const payload = draft.payload as { button?: string; rows?: never[] } | null;
    const content = draft.kind === "list" && payload?.rows ? { type: "list" as const, text: finalText, button: payload.button ?? "Voir", rows: payload.rows } : { type: "text" as const, text: finalText };
    if (!windowOpen(conv)) {
      await deps.sql`update wa_messages set status = 'draft' where id = ${draft.id as string}`;
      throw new HTTPException(409, { message: "Plus de 24 h sans message de l'élève : WhatsApp n'autorise plus de réponse libre." });
    }
    const providerId = (await deps.messaging.send({ phoneNumberId: account.phoneNumberId, accessToken: account.accessToken, to: conv.waId }, content)).id;
    await deps.sql`
      update wa_messages set status = ${edited ? "edited" : "sent"}, text = ${finalText}, original_text = ${draft.text as string}, provider_id = ${providerId}
      where id = ${draft.id as string}`;
    if (edited) await learnLive(deps, conv, finalText);
    return c.json({ ok: true, status: edited ? "edited" : "sent" });
  });

  r.post("/whatsapp/messages/:id/reject", async (c) => {
    const [d] = await deps.sql`
      update wa_messages set status = 'rejected', original_text = text where id = ${c.req.param("id")} and coach_id = ${coachId(c)} and status = 'draft' returning id`;
    if (!d) throw new HTTPException(409, { message: "Ce brouillon a déjà été traité" });
    return c.json({ ok: true });
  });

  // ---- Style profile and history import

  r.get("/whatsapp/style", async (c) => {
    const profile = await styleOf(deps, coachId(c));
    const [counts] = await deps.sql`
      select count(*)::int as examples, count(*) filter (where source = 'live')::int as live from style_examples where coach_id = ${coachId(c)}`;
    const imports = await userDb(deps, c, (tx) => tx`
      select source, messages, pairs, created_at from history_imports where coach_id = ${coachId(c)} order by created_at desc limit 10`);
    return c.json({
      profile,
      description: describeStyle(profile),
      learnt: profile.sampleSize > 0,
      examples: counts!.examples,
      liveExamples: counts!.live,
      imports: imports.map((i) => ({ ...i, createdAt: iso(i.createdAt) })),
    });
  });

  r.put("/whatsapp/style", async (c) => {
    const patch = await body(c, styleSchema);
    const current = await styleOf(deps, coachId(c));
    const next: StyleProfile = { ...DEFAULT_STYLE, ...current, ...patch, faq: patch.faq ?? current.faq } as StyleProfile;
    await userDb(deps, c, (tx) => tx`update coaches set style_profile = ${tx.json(next as never)} where id = ${coachId(c)}`);
    return c.json({ profile: next, description: describeStyle(next) });
  });

  r.get("/whatsapp/style/examples", async (c) => {
    const rows = await userDb(deps, c, (tx) => tx`
      select id, question, answer, source, created_at from style_examples where coach_id = ${coachId(c)} order by created_at desc limit 200`);
    return c.json(rows.map((r) => ({ ...r, createdAt: iso(r.createdAt) })));
  });

  r.delete("/whatsapp/style/examples/:id", async (c) => {
    await userDb(deps, c, (tx) => tx`delete from style_examples where id = ${c.req.param("id")} and coach_id = ${coachId(c)}`);
    return c.body(null, 204);
  });

  /**
   * "Exporter la discussion" files from WhatsApp (personal or Business). Analysed in memory:
   * only question → answer pairs and the style profile are kept, never the raw export.
   */
  r.post("/whatsapp/history/import", async (c) => {
    const input = await body(c, importSchema);
    let text = input.text ?? "";
    if (input.zipBase64) {
      try {
        const files = unzipSync(Buffer.from(input.zipBase64, "base64"));
        text = Object.entries(files)
          .filter(([name]) => name.toLowerCase().endsWith(".txt"))
          .map(([, data]) => strFromU8(data))
          .join("\n");
      } catch {
        throw new HTTPException(400, { message: "Fichier .zip illisible" });
      }
    }
    const [coach] = await userDb(deps, c, (tx) => tx`select timezone, display_name from coaches where id = ${coachId(c)}`);
    const lines = parseChatExport(text, coach!.timezone as string);
    if (lines.length < 2) throw new HTTPException(400, { message: "Aucun message reconnu : exporte la discussion « sans médias » depuis WhatsApp" });
    const authors = chatAuthors(lines);
    const coachName = input.coachName ?? authors.find((a) => a.name.toLowerCase().includes((coach!.displayName as string).toLowerCase().split(" ")[0]!))?.name;
    if (!coachName || !authors.some((a) => a.name === coachName)) {
      return c.json({ needsCoachName: true, authors }, 422);
    }
    const res = await learnFromHistory(
      deps,
      coachId(c),
      lines.map((l) => ({ ...l, fromCoach: l.author === coachName })),
      "import",
    );
    return c.json({ messages: res.messages, pairs: res.pairs, description: describeStyle(res.profile) }, 201);
  });

  // ---- Groups

  r.get("/whatsapp/groups", async (c) => {
    const rows = await userDb(deps, c, (tx) => tx`
      select g.*, ce.name as center_name from wa_groups g left join centers ce on ce.id = g.center_id
      where g.coach_id = ${coachId(c)} order by g.created_at`);
    return c.json(rows.map((g) => ({ ...g, createdAt: iso(g.createdAt) })));
  });

  r.post("/whatsapp/groups", async (c) => {
    const input = await body(c, z.object({ subject: z.string().trim().min(1).max(128), centerId: z.string().uuid().nullable().default(null), description: z.string().max(2048).optional() }));
    const account = await accountOf(deps, coachId(c));
    if (!account) throw new HTTPException(400, { message: "Connecte d'abord ton numéro WhatsApp" });
    const g = await deps.messaging.createGroup(account, input.subject, input.description);
    const [row] = await userDb(deps, c, (tx) => tx`
      insert into wa_groups (coach_id, center_id, group_id, subject, invite_link)
      values (${coachId(c)}, ${input.centerId}, ${g.groupId}, ${input.subject}, ${g.inviteLink}) returning *`);
    return c.json({ ...row, createdAt: iso(row!.createdAt) }, 201);
  });

  r.post("/whatsapp/groups/:id/messages", async (c) => {
    const input = await body(c, z.object({ text: z.string().trim().min(1).max(4096), pin: z.boolean().default(false) }));
    const [g] = await userDb(deps, c, (tx) => tx`select * from wa_groups where id = ${c.req.param("id")} and coach_id = ${coachId(c)}`);
    if (!g) notFound("Groupe");
    const account = await accountOf(deps, coachId(c));
    if (!account) throw new HTTPException(400, { message: "WhatsApp n'est pas connecté" });
    const target = { phoneNumberId: account.phoneNumberId, accessToken: account.accessToken, to: g.groupId as string, group: true };
    const sent = await deps.messaging.send(target, { type: "text", text: input.text });
    if (input.pin) {
      await deps.messaging.pin(target, sent.id, 7);
      await deps.sql`update wa_groups set pinned_message_id = ${sent.id} where id = ${g.id as string}`;
    }
    await deps.sql`
      insert into broadcasts (coach_id, channel, target, text, status, sent_at, provider_id)
      values (${coachId(c)}, 'whatsapp_group', ${g.groupId as string}, ${input.text}, 'sent', now(), ${sent.id})`;
    return c.json({ id: sent.id }, 201);
  });

  // ---- Recurring announcements

  r.get("/broadcast-rules", async (c) => {
    const rows = await userDb(deps, c, (tx) => tx`select * from broadcast_rules where coach_id = ${coachId(c)} order by created_at`);
    return c.json(rows.map(ruleOut));
  });

  r.post("/broadcast-rules", async (c) => {
    const s = await body(c, ruleSchema);
    if (s.channel === "whatsapp_group" && !s.waGroupId) throw new HTTPException(400, { message: "Choisis le groupe WhatsApp" });
    const [row] = await userDb(deps, c, (tx) => tx`
      insert into broadcast_rules (coach_id, channel, wa_group_id, center_id, session_type_id, weekday, time, horizon_days,
                                   require_approval, skip_if_empty, followup_weekday, enabled)
      values (${coachId(c)}, ${s.channel}, ${s.waGroupId}, ${s.centerId}, ${s.sessionTypeId}, ${s.weekday}, ${s.time}, ${s.horizonDays},
              ${s.requireApproval}, ${s.skipIfEmpty}, ${s.followupWeekday}, ${s.enabled})
      returning *`);
    return c.json(ruleOut(row!), 201);
  });

  r.patch("/broadcast-rules/:id", async (c) => {
    const s = await body(c, ruleSchema.partial());
    const [row] = await userDb(deps, c, (tx) => tx`
      update broadcast_rules set
        weekday = coalesce(${s.weekday ?? null}, weekday), time = coalesce(${s.time ?? null}::time, time),
        horizon_days = coalesce(${s.horizonDays ?? null}, horizon_days), require_approval = coalesce(${s.requireApproval ?? null}, require_approval),
        skip_if_empty = coalesce(${s.skipIfEmpty ?? null}, skip_if_empty), enabled = coalesce(${s.enabled ?? null}, enabled),
        followup_weekday = case when ${s.followupWeekday !== undefined} then ${s.followupWeekday ?? null} else followup_weekday end
      where id = ${c.req.param("id")} and coach_id = ${coachId(c)} returning *`);
    if (!row) notFound("Règle");
    return c.json(ruleOut(row));
  });

  r.delete("/broadcast-rules/:id", async (c) => {
    await userDb(deps, c, (tx) => tx`delete from broadcast_rules where id = ${c.req.param("id")} and coach_id = ${coachId(c)}`);
    return c.body(null, 204);
  });

  /** What the next post would say, right now. */
  r.post("/broadcasts/preview", async (c) => {
    const s = await body(c, z.object({ horizonDays: z.number().int().min(1).max(14).default(7), centerId: z.string().uuid().nullable().default(null), followup: z.boolean().default(false) }));
    return c.json(await announcementText(deps, coachId(c), s));
  });

  r.get("/broadcasts", async (c) => {
    const rows = await userDb(deps, c, (tx) => tx`
      select * from broadcasts where coach_id = ${coachId(c)} order by created_at desc limit 50`);
    return c.json(rows.map((b) => ({ ...b, createdAt: iso(b.createdAt), sentAt: b.sentAt ? iso(b.sentAt) : null })));
  });

  r.post("/broadcasts/:id/send", async (c) => {
    const { text } = await body(c, z.object({ text: z.string().trim().min(1).max(4096).optional() }));
    const b = await sendBroadcast(deps, coachId(c), c.req.param("id"), text);
    await userDb(deps, c, (tx) => audit(tx, { coachId: coachId(c), userId: c.get("userId"), action: "send", entity: "broadcast", entityId: b.id, after: { status: b.status } }));
    return c.json(b);
  });

  r.post("/broadcasts/:id/cancel", async (c) => {
    const [b] = await userDb(deps, c, (tx) => tx`
      update broadcasts set status = 'cancelled' where id = ${c.req.param("id")} and coach_id = ${coachId(c)} and status = 'proposed' returning id`);
    if (!b) throw new HTTPException(409, { message: "Cette annonce a déjà été traitée" });
    return c.json({ ok: true });
  });

  // ---- Sandbox: play a student (or the coach) writing to the assistant number

  r.post("/whatsapp/sandbox/inbound", async (c) => {
    if (deps.messaging.id !== "fake") throw new HTTPException(404, { message: "Bac à sable désactivé" });
    const s = await body(c, sandboxSchema);
    const account = await accountOf(deps, coachId(c));
    if (!account) throw new HTTPException(400, { message: "Connecte d'abord le numéro du bac à sable" });
    const from = digits(s.from);
    const base = { from, name: s.name, id: `sandbox.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`, timestamp: String(Math.floor(Date.now() / 1000)), phoneNumberId: account.phoneNumberId };
    let msg: InboundMessage;
    if (s.replyId) msg = { kind: "reply", ...base, replyId: s.replyId, title: s.replyTitle ?? s.text };
    else if (s.voice) {
      const mediaId = `media.${base.id}`;
      (deps.messaging as unknown as { media: Map<string, Uint8Array> }).media.set(mediaId, new TextEncoder().encode(s.text));
      msg = { kind: "audio", ...base, mediaId };
    } else msg = { kind: "text", ...base, text: s.text };
    await handleInbound(deps, account, msg, inbound);
    const [conv] = await deps.sql`select id from wa_conversations where coach_id = ${coachId(c)} and wa_id = ${from}`;
    const messages = conv
      ? await deps.sql`
          select id, direction, kind, text, payload, status, author, via_voice, created_at from wa_messages
          where conversation_id = ${conv.id as string} order by created_at desc limit 20`
      : [];
    return c.json({ conversationId: conv?.id ?? null, messages: messages.reverse().map((m) => ({ ...m, createdAt: iso(m.createdAt) })) });
  });

  return r;
}

/** Meta webhook: GET verification, POST events (signed with the app secret). */
export function whatsappWebhookRoutes(deps: Deps, inbound: InboundOptions) {
  const r = new Hono();
  r.get("/webhooks/whatsapp", (c) => {
    const q = c.req.query();
    if (q["hub.mode"] === "subscribe" && deps.env.WHATSAPP_VERIFY_TOKEN && q["hub.verify_token"] === deps.env.WHATSAPP_VERIFY_TOKEN) {
      return c.text(q["hub.challenge"] ?? "");
    }
    return c.text("forbidden", 403);
  });
  r.post("/webhooks/whatsapp", async (c) => {
    const raw = await c.req.text();
    if (!deps.messaging.verifySignature(raw, c.req.header("x-hub-signature-256"))) return c.text("bad signature", 401);
    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      return c.text("bad json", 400);
    }
    const batch = parseWebhook(payload);
    const work = processWebhook(deps, batch, (account, msg) => handleInbound(deps, account, msg, inbound));
    // Meta expects a quick 200 and retries otherwise: answer first, work after (tests wait for it).
    if (deps.env.NODE_ENV === "test") await work;
    else work.catch((err) => console.error("[whatsapp webhook]", err));
    return c.text("ok");
  });
  return r;
}
