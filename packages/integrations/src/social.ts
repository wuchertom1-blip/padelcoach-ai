/**
 * SocialProvider: Instagram Graph API (content publishing, accounts linked to a Facebook Page) in production,
 * an in-memory sandbox otherwise. Stories through the API need an Instagram Business account.
 */

export interface InstagramAccount {
  igUserId: string;
  username: string;
  pageName: string;
  /** Page access token: used for the Instagram Graph API calls. */
  accessToken: string;
}

export interface PublishInput {
  igUserId: string;
  accessToken: string;
  /** Public HTTPS URL of a JPEG/PNG (the API downloads it). */
  imageUrl: string;
  caption?: string;
  kind: "story" | "post";
}

export interface SocialProvider {
  readonly id: "instagram" | "fake";
  authUrl(state: string, redirectUri: string): string;
  /** Code → long-lived user token → Pages with an Instagram professional account. */
  connect(code: string, redirectUri: string): Promise<InstagramAccount[]>;
  publish(input: PublishInput): Promise<{ id: string }>;
}

export const INSTAGRAM_SCOPES = ["instagram_basic", "instagram_content_publish", "pages_show_list", "pages_read_engagement", "business_management"];

export class InstagramGraphProvider implements SocialProvider {
  readonly id = "instagram" as const;
  constructor(
    private readonly appId: string,
    private readonly appSecret: string,
    private readonly version = "v26.0",
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  private async get(path: string, params: Record<string, string>) {
    const res = await this.fetchImpl(`https://graph.facebook.com/${this.version}/${path}?${new URLSearchParams(params)}`);
    const body = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) throw new Error(`Instagram ${res.status}: ${body?.error?.message ?? "error"}`);
    return body;
  }

  private async post(path: string, params: Record<string, string>) {
    const res = await this.fetchImpl(`https://graph.facebook.com/${this.version}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params),
    });
    const body = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) throw new Error(`Instagram ${res.status}: ${body?.error?.message ?? "error"}`);
    return body;
  }

  authUrl(state: string, redirectUri: string) {
    const q = new URLSearchParams({ client_id: this.appId, redirect_uri: redirectUri, state, scope: INSTAGRAM_SCOPES.join(","), response_type: "code" });
    return `https://www.facebook.com/${this.version}/dialog/oauth?${q}`;
  }

  async connect(code: string, redirectUri: string) {
    const short = await this.get("oauth/access_token", { client_id: this.appId, client_secret: this.appSecret, redirect_uri: redirectUri, code });
    const long = await this.get("oauth/access_token", {
      grant_type: "fb_exchange_token",
      client_id: this.appId,
      client_secret: this.appSecret,
      fb_exchange_token: short.access_token,
    });
    const pages = await this.get("me/accounts", { access_token: long.access_token, fields: "name,access_token,instagram_business_account{id,username}" });
    return ((pages.data ?? []) as any[])
      .filter((p) => p.instagram_business_account?.id)
      .map((p) => ({
        igUserId: String(p.instagram_business_account.id),
        username: String(p.instagram_business_account.username ?? ""),
        pageName: String(p.name ?? ""),
        accessToken: String(p.access_token),
      }));
  }

  async publish(input: PublishInput) {
    const container = await this.post(`${input.igUserId}/media`, {
      access_token: input.accessToken,
      image_url: input.imageUrl,
      ...(input.kind === "story" ? { media_type: "STORIES" } : { caption: input.caption ?? "" }),
    });
    // The container must be FINISHED before publishing (usually immediate for images).
    for (let i = 0; i < 10; i++) {
      const st = await this.get(String(container.id), { access_token: input.accessToken, fields: "status_code" });
      if (st.status_code === "FINISHED") break;
      if (st.status_code === "ERROR" || st.status_code === "EXPIRED") throw new Error(`Instagram : média refusé (${st.status_code})`);
      await this.sleep(1500);
    }
    const done = await this.post(`${input.igUserId}/media_publish`, { access_token: input.accessToken, creation_id: String(container.id) });
    return { id: String(done.id) };
  }
}

export class FakeSocialProvider implements SocialProvider {
  readonly id = "fake" as const;
  readonly published: PublishInput[] = [];
  authUrl(state: string, redirectUri: string) {
    return `${redirectUri}?code=sandbox&state=${encodeURIComponent(state)}`;
  }
  async connect() {
    return [{ igUserId: "17840000000000000", username: "coach.sandbox", pageName: "Coach (bac à sable)", accessToken: "fake" }];
  }
  async publish(input: PublishInput) {
    this.published.push(input);
    return { id: `ig_media_${this.published.length}` };
  }
}
