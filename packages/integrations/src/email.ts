/** EmailProvider: Resend in production, an in-memory outbox in tests and local dev. */
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** e.g. an .ics invitation */
  attachments?: { filename: string; content: string; contentType: string }[];
}

export interface EmailProvider {
  readonly id: "resend" | "fake";
  send(message: EmailMessage): Promise<{ id: string }>;
}

export class ResendEmailProvider implements EmailProvider {
  readonly id = "resend" as const;
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(m: EmailMessage) {
    const res = await this.fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: this.from,
        to: [m.to],
        subject: m.subject,
        text: m.text,
        html: m.html,
        attachments: m.attachments?.map((a) => ({ filename: a.filename, content: Buffer.from(a.content).toString("base64"), content_type: a.contentType })),
      }),
    });
    const body = (await res.json()) as { id?: string; message?: string };
    if (!res.ok || !body.id) throw new Error(`Resend ${res.status}: ${body.message ?? "error"}`);
    return { id: body.id };
  }
}

export class FakeEmailProvider implements EmailProvider {
  readonly id = "fake" as const;
  readonly outbox: (EmailMessage & { id: string })[] = [];
  constructor(private readonly log = false) {}
  async send(m: EmailMessage) {
    const id = `email_${this.outbox.length + 1}`;
    this.outbox.push({ ...m, id });
    if (this.log) console.log(`[email] → ${m.to} · ${m.subject}\n${m.text}\n`);
    return { id };
  }
  to(address: string) {
    return this.outbox.filter((m) => m.to === address);
  }
}
