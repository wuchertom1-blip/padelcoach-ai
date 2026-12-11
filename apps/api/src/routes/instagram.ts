import { playtomicLink } from "@padelcoach/integrations";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { type AppEnv, type Ctx, type Deps, audit, body, notFound, userDb } from "../context.js";
import { sign, verifySigned } from "../crypto.js";
import { iso } from "../db.js";
import { confirmCourt, courtLessonSummary, readCourtToken } from "../services/courts.js";
import { announcementText, sendBroadcast } from "../services/broadcasts.js";
import { generateSlotsVisual, igAccountOf, mediaUrl, saveIgAccount } from "../services/instagram.js";

const esc = (s: string) => s.replace(/[&<>"']/g, (m) => `&#${m.charCodeAt(0)};`);
const callbackUrl = (deps: Deps) => new URL("/integrations/instagram/callback", deps.env.API_PUBLIC_URL).toString();

const draftSchema = z.object({
  format: z.enum(["story", "post"]),
  horizonDays: z.number().int().min(1).max(14).default(7),
  centerId: z.string().uuid().nullable().default(null),
  followup: z.boolean().default(false),
  caption: z.string().max(2200).optional(),
  /** A visual already generated (preview): published as shown. */
  mediaId: z.string().uuid().nullable().default(null),
  /** Publish right away instead of leaving it in the queue for approval. */
  publishNow: z.boolean().default(false),
});

const settingsSchema = z.object({
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  caption: z.string().max(500).optional(),
});

export function instagramRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  const coachId = (c: Ctx) => c.get("coachId");

  r.get("/instagram", async (c) => {
    const account = await igAccountOf(deps, coachId(c));
    const [coach] = await userDb(deps, c, (tx) => tx`select brand_color, instagram_caption from coaches where id = ${coachId(c)}`);
    return c.json({
      connected: Boolean(account),
      username: account?.username ?? null,
      pageName: account?.pageName ?? null,
      sandbox: account?.sandbox ?? deps.social.id === "fake",
      brandColor: coach!.brandColor,
      caption: coach!.instagramCaption,
    });
  });

  /** Sandbox: connect a fake account at once. Production: URL of Meta's OAuth dialog. */
  r.post("/instagram/connect", async (c) => {
    if (deps.social.id === "fake") {
      const [a] = await deps.social.connect("sandbox", callbackUrl(deps));
      await saveIgAccount(deps, coachId(c), a!, true);
      return c.json({ connected: true });
    }
    const state = sign(JSON.stringify({ coachId: coachId(c), exp: Date.now() + 10 * 60_000 }), deps.env.TOKEN_ENCRYPTION_KEY);
    return c.json({ url: deps.social.authUrl(state, callbackUrl(deps)) });
  });

  r.delete("/instagram/connect", async (c) => {
    await deps.sql`
      update integrations set status = 'revoked', encrypted_tokens = null, updated_at = now()
      where coach_id = ${coachId(c)} and provider = 'instagram'`;
    return c.body(null, 204);
  });

  r.patch("/instagram/settings", async (c) => {
    const s = await body(c, settingsSchema);
    await userDb(deps, c, (tx) => tx`
      update coaches set brand_color = coalesce(${s.brandColor ?? null}, brand_color),
                         instagram_caption = coalesce(${s.caption ?? null}, instagram_caption)
      where id = ${coachId(c)}`);
    return c.json({ ok: true });
  });

  /** Renders the visual (not published). */
  r.post("/instagram/visual", async (c) => {
    const s = await body(c, draftSchema.pick({ format: true, horizonDays: true, centerId: true, followup: true }));
    return c.json(await generateSlotsVisual(deps, coachId(c), s), 201);
  });

  /** Visual + caption as a broadcast: proposed (to approve in the queue) or published at once. */
  r.post("/instagram/drafts", async (c) => {
    const s = await body(c, draftSchema);
    if (!(await igAccountOf(deps, coachId(c)))) throw new HTTPException(400, { message: "Connecte d'abord ton compte Instagram" });
    let v: { url: string; caption: string; count: number };
    if (s.mediaId) {
      const [m] = await deps.sql`select id from media_assets where id = ${s.mediaId} and coach_id = ${coachId(c)} and kind = ${s.format}`;
      if (!m) notFound("Visuel");
      const fresh = await announcementText(deps, coachId(c), { horizonDays: s.horizonDays, centerId: s.centerId, followup: s.followup });
      v = { url: mediaUrl(deps, s.mediaId), caption: fresh.text ?? "", count: fresh.count };
    } else {
      v = await generateSlotsVisual(deps, coachId(c), s);
    }
    const [b] = await deps.sql`
      insert into broadcasts (coach_id, channel, target, text, media_url, status)
      values (${coachId(c)}, ${s.format === "story" ? "instagram_story" : "instagram_post"}, 'instagram', ${s.caption ?? v.caption}, ${v.url}, 'proposed')
      returning *`;
    await userDb(deps, c, (tx) => audit(tx, { coachId: coachId(c), userId: c.get("userId"), action: "create", entity: "broadcast", entityId: b!.id as string, after: { channel: b!.channel } }));
    const out = s.publishNow ? await sendBroadcast(deps, coachId(c), b!.id as string) : (b as Record<string, unknown>);
    return c.json({ ...out, createdAt: iso(b!.createdAt), sentAt: (out as { sentAt?: unknown }).sentAt ? iso((out as { sentAt: Date }).sentAt) : null, count: v.count }, 201);
  });

  /** Courts to book: lessons with students whose court is not booked yet, with the Playtomic link. */
  r.get("/courts/pending", async (c) => {
    const rows = await userDb(deps, c, (tx) => tx`
      select l.id, l.starts_at, l.ends_at, l.court_status, l.court_requested_at, ce.id as center_id, ce.name as center_name,
             ce.court_mode, ce.playtomic_url
      from lessons l join centers ce on ce.id = l.center_id
      where l.coach_id = ${coachId(c)} and l.status in ('scheduled', 'confirmed') and l.court_status in ('to_book', 'requested')
        and l.starts_at > now() and exists (select 1 from bookings b where b.lesson_id = l.id and b.status in ('booked', 'pending_payment'))
      order by l.starts_at limit 50`);
    return c.json(
      rows.map((l) => ({
        id: l.id,
        startsAt: iso(l.startsAt),
        endsAt: iso(l.endsAt),
        courtStatus: l.courtStatus,
        courtMode: l.courtMode,
        centerId: l.centerId,
        centerName: l.centerName,
        requestedAt: l.courtRequestedAt ? iso(l.courtRequestedAt) : null,
        playtomicUrl: playtomicLink({ name: l.centerName as string, playtomicUrl: l.playtomicUrl as string | null }),
      })),
    );
  });

  r.post("/lessons/:id/court", async (c) => {
    const s = await body(c, z.object({ status: z.enum(["to_book", "requested", "booked", "not_needed"]), reference: z.string().trim().max(80).nullable().default(null) }));
    const [row] = await userDb(deps, c, (tx) => tx`
      update lessons set court_status = ${s.status}, court_reference = coalesce(${s.reference}, court_reference)
      where id = ${c.req.param("id")} and coach_id = ${coachId(c)} returning id, court_status, court_reference`);
    if (!row) notFound("Cours");
    return c.json(row);
  });

  return r;
}

/** Public: generated images (Instagram downloads them), OAuth callback, club's court confirmation. */
export function instagramPublicRoutes(deps: Deps) {
  const r = new Hono();

  r.get("/public/media/:file", async (c) => {
    const m = /^([0-9a-f-]{36})\.png$/.exec(c.req.param("file"));
    if (!m) throw new HTTPException(404, { message: "Introuvable" });
    const [a] = await deps.sql`select bytes, content_type from media_assets where id = ${m[1]!}`;
    if (!a) throw new HTTPException(404, { message: "Introuvable" });
    return c.body(new Uint8Array(a.bytes as Buffer), 200, { "content-type": a.contentType as string, "cache-control": "public, max-age=604800, immutable" });
  });

  r.get("/integrations/instagram/callback", async (c) => {
    const raw = verifySigned(c.req.query("state") ?? "", deps.env.TOKEN_ENCRYPTION_KEY);
    const state = raw ? (JSON.parse(raw) as { coachId: string; exp: number }) : null;
    if (!state || state.exp < Date.now()) throw new HTTPException(400, { message: "Lien expiré, recommence la connexion" });
    const back = new URL("/instagram", deps.env.APP_PUBLIC_URL);
    const code = c.req.query("code");
    if (!code) {
      back.searchParams.set("error", "denied");
      return c.redirect(back.toString());
    }
    const accounts = await deps.social.connect(code, callbackUrl(deps));
    if (!accounts.length) {
      back.searchParams.set("error", "no_business_account");
      return c.redirect(back.toString());
    }
    // One Instagram account per coach: the first professional account found (pages are usually one).
    await saveIgAccount(deps, state.coachId, accounts[0]!, deps.social.id === "fake");
    back.searchParams.set("connected", "1");
    return c.redirect(back.toString());
  });

  const page = (title: string, inner: string) => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>
body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;display:grid;place-items:center;min-height:100vh;margin:0}
.card{background:#1e293b;padding:28px;border-radius:16px;max-width:420px;width:90%}h1{font-size:22px;margin:0 0 12px}p{color:#94a3b8;line-height:1.5}
input{width:100%;box-sizing:border-box;padding:12px;border-radius:10px;border:1px solid #334155;background:#0f172a;color:#e2e8f0;font-size:15px;margin-top:6px}
button{width:100%;padding:14px;border:0;border-radius:10px;font-size:16px;font-weight:600;cursor:pointer;margin-top:14px;background:#22c55e;color:#052e16}
</style></head><body><div class="card">${inner}</div></body></html>`;

  r.get("/public/court/:token", async (c) => {
    const lessonId = readCourtToken(deps, c.req.param("token"));
    const l = lessonId ? await courtLessonSummary(deps, lessonId) : null;
    if (!l) return c.html(page("Lien expiré", "<h1>Lien expiré</h1><p>Ce lien n'est plus valable.</p>"), 404);
    if (l.cancelled) return c.html(page("Cours annulé", `<h1>Cours annulé</h1><p>Le cours de ${esc(l.coachName)} ${esc(l.when)} a été annulé : le terrain n'est plus nécessaire.</p>`));
    if (l.courtStatus === "booked") return c.html(page("Déjà confirmé", `<h1>Merci, c'est noté ✅</h1><p>Terrain confirmé pour ${esc(l.coachName)}, ${esc(l.when)} à ${esc(l.centerName)}.</p>`));
    return c.html(
      page(
        "Confirmer le terrain",
        `<h1>Terrain pour ${esc(l.coachName)}</h1><p>${esc(l.when)} · ${esc(l.centerName)}</p>
<form method="post"><label>Numéro de terrain ou référence (facultatif)<input name="reference" maxlength="80"></label>
<button type="submit">Terrain réservé</button></form>`,
      ),
    );
  });

  r.post("/public/court/:token", async (c) => {
    const lessonId = readCourtToken(deps, c.req.param("token"));
    if (!lessonId) return c.html(page("Lien expiré", "<h1>Lien expiré</h1><p>Ce lien n'est plus valable.</p>"), 404);
    const form = await c.req.parseBody();
    const reference = typeof form.reference === "string" && form.reference.trim() ? form.reference.trim().slice(0, 80) : null;
    const done = await confirmCourt(deps, lessonId, reference);
    const l = await courtLessonSummary(deps, lessonId);
    if (!done || !l) return c.html(page("Cours annulé", "<h1>Ce cours n'a plus lieu</h1><p>Le terrain n'est plus nécessaire, merci.</p>"));
    return c.html(page("Merci", `<h1>Merci, c'est noté ✅</h1><p>${esc(l.coachName)} est prévenu : terrain réservé ${esc(l.when)} à ${esc(l.centerName)}.</p>`));
  });

  return r;
}
