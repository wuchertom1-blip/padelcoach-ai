import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * MessagingProvider: WhatsApp Business Platform (Cloud API) in production, an in-memory
 * sandbox in tests and in the demo. Only official endpoints: no unofficial WhatsApp automation.
 */

export interface InteractiveRow {
  id: string;
  title: string;
  description?: string;
}

export type OutboundContent =
  | { type: "text"; text: string }
  /** Up to 3 reply buttons. */
  | { type: "buttons"; text: string; buttons: { id: string; title: string }[] }
  /** Interactive list (up to 10 rows). */
  | { type: "list"; text: string; button: string; rows: InteractiveRow[] }
  /** Approved template, required outside the 24 h customer service window. */
  | { type: "template"; name: string; language: string; params: string[] }
  /** Voice note: OGG/OPUS bytes. */
  | { type: "audio"; audio: Uint8Array };

export interface SendTarget {
  /** Coach's WhatsApp phone number id (Cloud API). */
  phoneNumberId: string;
  accessToken: string;
  /** Recipient phone (E.164 digits) or group id. */
  to: string;
  group?: boolean;
}

export type InboundMessage =
  | { kind: "text"; from: string; name?: string; id: string; timestamp: string; text: string; phoneNumberId: string }
  | { kind: "reply"; from: string; name?: string; id: string; timestamp: string; replyId: string; title: string; phoneNumberId: string }
  | { kind: "audio"; from: string; name?: string; id: string; timestamp: string; mediaId: string; phoneNumberId: string };

/** History shared once by Meta when a WhatsApp Business app number connects in coexistence mode. */
export interface HistoryMessage {
  threadId: string;
  from: string;
  timestamp: string;
  text: string;
}

export interface WebhookBatch {
  messages: InboundMessage[];
  history: HistoryMessage[];
  /** Messages the coach typed himself in the WhatsApp Business app (coexistence). */
  echoes: { phoneNumberId: string; to: string; text: string; timestamp: string }[];
  groups: { groupId: string; inviteLink?: string; subject?: string }[];
}

export interface MessagingProvider {
  readonly id: "whatsapp" | "fake";
  send(target: SendTarget, content: OutboundContent): Promise<{ id: string }>;
  createGroup(account: Omit<SendTarget, "to" | "group">, subject: string, description?: string): Promise<{ groupId: string; inviteLink: string | null }>;
  inviteLink(account: Omit<SendTarget, "to" | "group">, groupId: string): Promise<string>;
  pin(target: SendTarget, messageId: string, days: number): Promise<void>;
  /** Coexistence: ask Meta to share the WhatsApp Business app history (once, soon after connection). */
  requestHistorySync(account: Omit<SendTarget, "to" | "group">): Promise<void>;
  downloadMedia(accessToken: string, mediaId: string): Promise<Uint8Array>;
  /** Embedded Signup: exchanges the code from Meta's popup for a business token. */
  exchangeCode(appId: string, code: string): Promise<string>;
  /** Subscribes our app to the coach's WhatsApp Business Account webhooks. */
  subscribeApp(accessToken: string, wabaId: string): Promise<void>;
  /** X-Hub-Signature-256 check on the raw body. */
  verifySignature(rawBody: string, signature: string | undefined): boolean;
}

export function parseWebhook(payload: unknown): WebhookBatch {
  const out: WebhookBatch = { messages: [], history: [], echoes: [], groups: [] };
  const entries = (payload as { entry?: unknown[] })?.entry ?? [];
  for (const entry of entries as { changes?: { field?: string; value?: any }[] }[]) {
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};
      const phoneNumberId: string = v.metadata?.phone_number_id ?? "";
      if (change.field === "messages") {
        const names = new Map<string, string>((v.contacts ?? []).map((c: any) => [c.wa_id, c.profile?.name]));
        for (const m of v.messages ?? []) {
          const base = { from: String(m.from), name: names.get(m.from), id: String(m.id), timestamp: String(m.timestamp), phoneNumberId };
          if (m.type === "text") out.messages.push({ kind: "text", ...base, text: String(m.text?.body ?? "") });
          else if (m.type === "interactive") {
            const r = m.interactive?.list_reply ?? m.interactive?.button_reply;
            if (r) out.messages.push({ kind: "reply", ...base, replyId: String(r.id), title: String(r.title ?? "") });
          } else if (m.type === "button") {
            out.messages.push({ kind: "reply", ...base, replyId: String(m.button?.payload ?? ""), title: String(m.button?.text ?? "") });
          } else if (m.type === "audio") out.messages.push({ kind: "audio", ...base, mediaId: String(m.audio?.id ?? "") });
        }
      } else if (change.field === "history") {
        for (const h of v.history ?? []) {
          for (const t of h.threads ?? []) {
            for (const m of t.messages ?? []) {
              if (m.type === "text" && m.text?.body) {
                out.history.push({ threadId: String(t.id), from: String(m.from), timestamp: String(m.timestamp), text: String(m.text.body) });
              }
            }
          }
        }
      } else if (change.field === "smb_message_echoes") {
        for (const m of v.message_echoes ?? []) {
          if (m.type === "text" && m.text?.body) {
            out.echoes.push({ phoneNumberId, to: String(m.to), text: String(m.text.body), timestamp: String(m.timestamp) });
          }
        }
      } else if (change.field === "group_lifecycle_update") {
        for (const g of v.groups ?? [v]) {
          if (g?.group_id) out.groups.push({ groupId: String(g.group_id), inviteLink: g.invite_link, subject: g.subject });
        }
      }
    }
  }
  return out;
}

export function hubSignature(rawBody: string, appSecret: string): string {
  return `sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`;
}

function checkSignature(rawBody: string, signature: string | undefined, secret: string): boolean {
  if (!signature) return false;
  const a = Buffer.from(hubSignature(rawBody, secret));
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Body of POST /{phone-number-id}/messages for one content. */
export function messageBody(to: string, content: Exclude<OutboundContent, { type: "audio" }> | { type: "audio"; mediaId: string }, group = false) {
  const base = { messaging_product: "whatsapp", recipient_type: group ? "group" : "individual", to };
  switch (content.type) {
    case "text":
      return { ...base, type: "text", text: { preview_url: true, body: content.text } };
    case "buttons":
      return {
        ...base,
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: content.text },
          action: { buttons: content.buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: b.id, title: b.title.slice(0, 20) } })) },
        },
      };
    case "list":
      return {
        ...base,
        type: "interactive",
        interactive: {
          type: "list",
          body: { text: content.text },
          action: {
            button: content.button.slice(0, 20),
            sections: [{ title: "Créneaux", rows: content.rows.slice(0, 10).map((r) => ({ id: r.id, title: r.title.slice(0, 24), description: r.description?.slice(0, 72) })) }],
          },
        },
      };
    case "template":
      return {
        ...base,
        type: "template",
        template: {
          name: content.name,
          language: { code: content.language },
          components: content.params.length ? [{ type: "body", parameters: content.params.map((p) => ({ type: "text", text: p })) }] : [],
        },
      };
    case "audio":
      return { ...base, type: "audio", audio: { id: content.mediaId } };
  }
}

export class WhatsAppCloudProvider implements MessagingProvider {
  readonly id = "whatsapp" as const;
  constructor(
    private readonly appSecret: string,
    private readonly version = "v26.0",
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private url(path: string) {
    return `https://graph.facebook.com/${this.version}/${path}`;
  }

  private async call(token: string, path: string, init: { method?: string; json?: unknown; form?: FormData } = {}) {
    const res = await this.fetchImpl(this.url(path), {
      method: init.method ?? (init.json || init.form ? "POST" : "GET"),
      headers: { authorization: `Bearer ${token}`, ...(init.json ? { "content-type": "application/json" } : {}) },
      body: init.json ? JSON.stringify(init.json) : init.form,
    });
    const body = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) throw new Error(`WhatsApp ${res.status}: ${body?.error?.message ?? "error"}`);
    return body;
  }

  async send(t: SendTarget, content: OutboundContent) {
    let payload;
    if (content.type === "audio") {
      const form = new FormData();
      form.append("messaging_product", "whatsapp");
      form.append("type", "audio/ogg");
      form.append("file", new Blob([content.audio as BlobPart], { type: "audio/ogg" }), "reponse.ogg");
      const media = await this.call(t.accessToken, `${t.phoneNumberId}/media`, { form });
      payload = messageBody(t.to, { type: "audio", mediaId: String(media.id) }, t.group);
    } else {
      payload = messageBody(t.to, content, t.group);
    }
    const r = await this.call(t.accessToken, `${t.phoneNumberId}/messages`, { json: payload });
    return { id: String(r.messages?.[0]?.id ?? "") };
  }

  async createGroup(a: Omit<SendTarget, "to" | "group">, subject: string, description?: string) {
    const r = await this.call(a.accessToken, `${a.phoneNumberId}/groups`, {
      json: { messaging_product: "whatsapp", subject: subject.slice(0, 128), description, join_approval_mode: "auto_approve" },
    });
    const groupId = String(r.id ?? r.group_id ?? "");
    // The invite link also arrives with the group_lifecycle_update webhook.
    let inviteLink: string | null = null;
    try {
      inviteLink = await this.inviteLink(a, groupId);
    } catch {
      inviteLink = null;
    }
    return { groupId, inviteLink };
  }

  async inviteLink(a: Omit<SendTarget, "to" | "group">, groupId: string) {
    const r = await this.call(a.accessToken, `${groupId}/invite_link`);
    return String(r.invite_link);
  }

  async pin(t: SendTarget, messageId: string, days: number) {
    await this.call(t.accessToken, `${t.phoneNumberId}/messages`, {
      json: { messaging_product: "whatsapp", recipient_type: "group", to: t.to, type: "pin", pin: { type: "pin", message_id: messageId, expiration_days: days } },
    });
  }

  async requestHistorySync(a: Omit<SendTarget, "to" | "group">) {
    await this.call(a.accessToken, `${a.phoneNumberId}/smb_app_data`, { json: { messaging_product: "whatsapp", sync_type: "history" } });
  }

  async downloadMedia(token: string, mediaId: string) {
    const meta = await this.call(token, mediaId);
    const res = await this.fetchImpl(String(meta.url), { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`WhatsApp media ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }

  async exchangeCode(appId: string, code: string) {
    const q = new URLSearchParams({ client_id: appId, client_secret: this.appSecret, code });
    const res = await this.fetchImpl(this.url(`oauth/access_token?${q}`));
    const body = (await res.json().catch(() => ({}))) as any;
    if (!res.ok || !body.access_token) throw new Error(`Meta OAuth ${res.status}: ${body?.error?.message ?? "error"}`);
    return String(body.access_token);
  }

  async subscribeApp(token: string, wabaId: string) {
    await this.call(token, `${wabaId}/subscribed_apps`, { json: {} });
  }

  verifySignature(rawBody: string, signature: string | undefined) {
    return checkSignature(rawBody, signature, this.appSecret);
  }
}

export interface SentMessage {
  id: string;
  phoneNumberId: string;
  to: string;
  group: boolean;
  content: OutboundContent;
}

/** Sandbox: keeps every message in memory; groups get a fake invite link. Media ids are the audio text itself. */
export class FakeMessagingProvider implements MessagingProvider {
  readonly id = "fake" as const;
  readonly outbox: SentMessage[] = [];
  readonly groups = new Map<string, { subject: string; pinned: string[] }>();
  readonly historyRequests: string[] = [];
  readonly media = new Map<string, Uint8Array>();
  constructor(private readonly appSecret = "fake-app-secret") {}

  async send(t: SendTarget, content: OutboundContent) {
    const id = `wamid.fake${this.outbox.length + 1}`;
    this.outbox.push({ id, phoneNumberId: t.phoneNumberId, to: t.to, group: Boolean(t.group), content });
    return { id };
  }
  async createGroup(_a: Omit<SendTarget, "to" | "group">, subject: string) {
    const groupId = `group_${this.groups.size + 1}_${Date.now().toString(36)}`;
    this.groups.set(groupId, { subject, pinned: [] });
    return { groupId, inviteLink: `https://chat.whatsapp.com/${groupId}` };
  }
  async inviteLink(_a: Omit<SendTarget, "to" | "group">, groupId: string) {
    return `https://chat.whatsapp.com/${groupId}`;
  }
  async pin(t: SendTarget, messageId: string) {
    this.groups.get(t.to)?.pinned.push(messageId);
  }
  async requestHistorySync(a: Omit<SendTarget, "to" | "group">) {
    this.historyRequests.push(a.phoneNumberId);
  }
  async downloadMedia(_token: string, mediaId: string) {
    return this.media.get(mediaId) ?? new TextEncoder().encode(mediaId);
  }
  async exchangeCode(_appId: string, code: string) {
    return `fake-token-${code}`;
  }
  async subscribeApp() {}
  verifySignature(rawBody: string, signature: string | undefined) {
    return checkSignature(rawBody, signature, this.appSecret);
  }
  sign(rawBody: string) {
    return hubSignature(rawBody, this.appSecret);
  }
  to(phone: string) {
    return this.outbox.filter((m) => m.to === phone);
  }
}
