import type { InstagramAccount } from "@padelcoach/integrations";
import type { Deps } from "../context.js";
import { decrypt, encrypt } from "../crypto.js";
import { type BroadcastRow, announcementText, registerPublisher } from "./broadcasts.js";
import { type VisualFormat, renderSlotsVisual } from "./visuals.js";

/**
 * Instagram: the coach's professional account (linked to a Facebook Page), free-slots visuals
 * stored in media_assets and served at a public URL, story / post publishing through the
 * broadcasts pipeline (same recurring rules and approval as WhatsApp announcements).
 */

export interface IgAccount extends InstagramAccount {
  coachId: string;
  sandbox: boolean;
}

export async function igAccountOf(deps: Deps, coachId: string): Promise<IgAccount | null> {
  const [row] = await deps.sql`
    select external_id, encrypted_tokens, metadata from integrations
    where coach_id = ${coachId} and provider = 'instagram' and status = 'connected'`;
  if (!row) return null;
  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  const tokens = row.encryptedTokens ? JSON.parse(decrypt(row.encryptedTokens as string, deps.env.TOKEN_ENCRYPTION_KEY)) : {};
  return {
    coachId,
    igUserId: row.externalId as string,
    username: String(meta.username ?? ""),
    pageName: String(meta.pageName ?? ""),
    accessToken: String(tokens.accessToken ?? ""),
    sandbox: Boolean(meta.sandbox),
  };
}

export async function saveIgAccount(deps: Deps, coachId: string, a: InstagramAccount, sandbox: boolean) {
  const meta = { username: a.username, pageName: a.pageName, sandbox, connectedAt: new Date().toISOString() };
  const enc = encrypt(JSON.stringify({ accessToken: a.accessToken }), deps.env.TOKEN_ENCRYPTION_KEY);
  await deps.sql`
    insert into integrations (coach_id, provider, status, encrypted_tokens, metadata, external_id)
    values (${coachId}, 'instagram', 'connected', ${enc}, ${deps.sql.json(meta)}, ${a.igUserId})
    on conflict (coach_id, provider) do update set status = 'connected', encrypted_tokens = excluded.encrypted_tokens,
      metadata = excluded.metadata, external_id = excluded.external_id, updated_at = now()`;
}

export const mediaUrl = (deps: Deps, id: string) => new URL(`/public/media/${id}.png`, deps.env.API_PUBLIC_URL).toString();

/** Renders the free-slots visual of the next days and stores it. Returns its public URL. */
export async function generateSlotsVisual(
  deps: Deps,
  coachId: string,
  opts: { format: VisualFormat; horizonDays?: number; centerId?: string | null; followup?: boolean; now?: Date },
): Promise<{ id: string; url: string; caption: string; count: number }> {
  const [coach] = await deps.sql`select display_name, slug, timezone, brand_color, instagram_caption from coaches where id = ${coachId}`;
  const ann = await announcementText(deps, coachId, { horizonDays: opts.horizonDays ?? 7, centerId: opts.centerId, followup: opts.followup, now: opts.now });
  const host = new URL(deps.env.APP_PUBLIC_URL).host;
  const png = await renderSlotsVisual({
    format: opts.format,
    coachName: coach!.displayName as string,
    color: coach!.brandColor as string,
    title: opts.followup ? "Il reste des places" : "Mes créneaux libres",
    footer: `Réserve sur ${host}/c/${coach!.slug as string}`,
    slots: ann.slots,
    zone: coach!.timezone as string,
  });
  const [asset] = await deps.sql`
    insert into media_assets (coach_id, kind, bytes) values (${coachId}, ${opts.format}, ${png}) returning id`;
  const extra = String(coach!.instagramCaption ?? "").trim();
  const caption = [ann.text ?? "Complet cette semaine, merci à tous 🙏", extra].filter(Boolean).join("\n\n").slice(0, 2200);
  return { id: asset!.id as string, url: mediaUrl(deps, asset!.id as string), caption, count: ann.count };
}

async function publishInstagram(deps: Deps, b: BroadcastRow): Promise<{ providerId: string; mediaUrl: string }> {
  const account = await igAccountOf(deps, b.coachId);
  if (!account) throw new Error("Instagram n'est pas connecté");
  const kind = b.channel === "instagram_story" ? "story" : "post";
  let url = b.mediaUrl;
  if (!url) {
    let horizonDays = 7;
    if (b.ruleId) {
      const [rule] = await deps.sql`select horizon_days from broadcast_rules where id = ${b.ruleId}`;
      horizonDays = (rule?.horizonDays as number | undefined) ?? 7;
    }
    url = (await generateSlotsVisual(deps, b.coachId, { format: kind, horizonDays })).url;
  }
  const res = await deps.social.publish({ igUserId: account.igUserId, accessToken: account.accessToken, imageUrl: url, caption: b.text, kind });
  return { providerId: res.id, mediaUrl: url };
}

registerPublisher("instagram_story", publishInstagram);
registerPublisher("instagram_post", publishInstagram);
