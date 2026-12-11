import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { type Card, type InternalApi, ToolError, httpMessage } from "../ai/context.js";
import { actionCard, cancelAction, executeAction, runChat, undoAction, usageOf } from "../ai/engine.js";
import { type AppEnv, type Ctx, type Deps, body, notFound, userDb } from "../context.js";

const chatSchema = z.object({
  conversationId: z.string().uuid().nullable().optional(),
  text: z.string().trim().min(1).max(4000),
  viaVoice: z.boolean().optional(),
});

const settingsSchema = z.object({
  autoMode: z.boolean().optional(),
  monthlyBudgetCents: z.number().int().min(0).max(100000).optional(),
  sharePrivateNotes: z.boolean().optional(),
});

type FetchApp = { request: (path: string, init: RequestInit) => Response | Promise<Response> };

/** The agents call the API itself with the caller's own credentials: same endpoints, same rights, same checks. */
function internalApi(app: FetchApp, c: Ctx): InternalApi {
  const headers: Record<string, string> = { "content-type": "application/json", "x-coach-id": c.get("coachId") };
  for (const h of ["authorization", "x-dev-user-id"]) {
    const v = c.req.header(h);
    if (v) headers[h] = v;
  }
  return async (method, path, payload) => {
    const res = await app.request(path, { method, headers, body: payload === undefined ? undefined : JSON.stringify(payload) });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!res.ok) throw new ToolError(typeof data === "object" && data?.error ? data.error : `Erreur ${res.status}`);
    return data;
  };
}

export function aiRoutes(deps: Deps, getApp: () => FetchApp) {
  const r = new Hono<AppEnv>();
  const who = (c: Ctx) => ({ userId: c.get("userId"), coachId: c.get("coachId") });

  /** One chat turn. With Accept: text/event-stream the reply streams (agent, delta, card, done | error). */
  r.post("/ai/chat", async (c) => {
    const input = await body(c, chatSchema);
    const api = internalApi(getApp(), c);
    const [coach] = await userDb(deps, c, (tx) => tx`select ai_monthly_budget_cents from coaches where id = ${c.get("coachId")}`);
    if ((await usageOf(deps, c.get("coachId"))).costCents >= (coach!.aiMonthlyBudgetCents as number)) {
      throw new HTTPException(402, { message: "Budget IA du mois atteint : augmente-le dans les réglages de l'assistant." });
    }
    if (!(c.req.header("accept") ?? "").includes("text/event-stream")) {
      return c.json(await runChat(deps, deps.llm, api, who(c), input));
    }
    return streamSSE(c, async (stream) => {
      const abort = new AbortController();
      stream.onAbort(() => abort.abort());
      let queue = Promise.resolve();
      const send = (event: string, data: unknown) => {
        queue = queue.then(() => stream.writeSSE({ event, data: JSON.stringify(data) }));
      };
      try {
        const out = await runChat(
          deps,
          deps.llm,
          api,
          who(c),
          input,
          {
            onAgent: (agent) => send("agent", { agent }),
            onDelta: (text) => send("delta", { text }),
            onCard: (card) => send("card", card),
          },
          abort.signal,
        );
        send("done", out);
      } catch (err) {
        send("error", { error: httpMessage(err), status: err instanceof HTTPException ? err.status : 500 });
      }
      await queue;
    });
  });

  r.get("/ai/conversations", async (c) =>
    c.json(
      await userDb(deps, c, (tx) => tx`
        select id, title, created_at, updated_at from ai_conversations
        where coach_id = ${c.get("coachId")} order by updated_at desc limit 50`),
    ),
  );

  r.get("/ai/conversations/:id", async (c) => {
    const out = await userDb(deps, c, async (tx) => {
      const [conv] = await tx`select id, title, created_at, updated_at from ai_conversations where id = ${c.req.param("id")} and coach_id = ${c.get("coachId")}`;
      if (!conv) return null;
      const messages = await tx`
        select id, role, agent, text, cards, via_voice, created_at from ai_messages where conversation_id = ${conv.id as string} order by created_at`;
      const actions = await tx`select * from ai_actions where conversation_id = ${conv.id as string}`;
      const byId = new Map(actions.map((a) => [a.id as string, a]));
      // Cards keep the action id; the status comes from the journal (validated, cancelled, undone since).
      for (const m of messages) {
        m.cards = (m.cards as Card[]).map((card) => (card.type === "action" && byId.has(card.actionId) ? actionCard(byId.get(card.actionId)!) : card));
      }
      return { ...conv, messages };
    });
    if (!out) notFound("Conversation");
    return c.json(out);
  });

  r.delete("/ai/conversations/:id", async (c) => {
    await userDb(deps, c, async (tx) => {
      const [row] = await tx`delete from ai_conversations where id = ${c.req.param("id")} and coach_id = ${c.get("coachId")} returning id`;
      if (!row) notFound("Conversation");
    });
    return c.json({ ok: true });
  });

  r.post("/ai/actions/:id/confirm", async (c) => c.json(await executeAction(deps, internalApi(getApp(), c), who(c), c.req.param("id"))));
  r.post("/ai/actions/:id/cancel", async (c) => c.json(await cancelAction(deps, who(c), c.req.param("id"))));
  r.post("/ai/actions/:id/undo", async (c) => c.json(await undoAction(deps, internalApi(getApp(), c), who(c), c.req.param("id"))));

  /** Audit journal of the assistant's actions. */
  r.get("/ai/actions", async (c) =>
    c.json(
      await userDb(deps, c, async (tx) => {
        const rows = await tx`
          select a.*, p.full_name as decided_by_name from ai_actions a left join profiles p on p.id = a.decided_by
          where a.coach_id = ${c.get("coachId")} order by a.created_at desc limit 100`;
        return rows.map((a) => ({
          ...actionCard(a),
          agent: a.agent,
          tool: a.tool,
          autoExecuted: a.autoExecuted,
          conversationId: a.conversationId,
          decidedByName: a.decidedByName ?? null,
          createdAt: a.createdAt,
          executedAt: a.executedAt,
          undoneAt: a.undoneAt,
        }));
      }),
    ),
  );

  r.get("/ai/settings", async (c) => {
    const [coach] = await userDb(deps, c, (tx) => tx`
      select ai_auto_mode, ai_monthly_budget_cents, ai_share_private_notes from coaches where id = ${c.get("coachId")}`);
    return c.json({
      provider: deps.llm.id,
      autoMode: coach!.aiAutoMode,
      monthlyBudgetCents: coach!.aiMonthlyBudgetCents,
      sharePrivateNotes: coach!.aiSharePrivateNotes,
      usage: await usageOf(deps, c.get("coachId")),
    });
  });

  r.patch("/ai/settings", async (c) => {
    const input = await body(c, settingsSchema);
    await userDb(deps, c, async (tx) => {
      const [row] = await tx`
        update coaches set
          ai_auto_mode = coalesce(${input.autoMode ?? null}, ai_auto_mode),
          ai_monthly_budget_cents = coalesce(${input.monthlyBudgetCents ?? null}, ai_monthly_budget_cents),
          ai_share_private_notes = coalesce(${input.sharePrivateNotes ?? null}, ai_share_private_notes)
        where id = ${c.get("coachId")} returning id`;
      if (!row) throw new HTTPException(403, { message: "Seul le coach peut changer ces réglages" });
    });
    return c.json({ ok: true });
  });

  return r;
}
