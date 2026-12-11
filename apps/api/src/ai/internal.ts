import { internalToken } from "../auth.js";
import type { Ctx, Deps } from "../context.js";
import { type InternalApi, ToolError } from "./context.js";

export type FetchApp = { request: (path: string, init: RequestInit) => Response | Promise<Response> };

function caller(app: FetchApp, headers: Record<string, string>): InternalApi {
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

/** The agents call the API itself with the caller's own credentials: same endpoints, same rights, same checks. */
export function internalApi(app: FetchApp, c: Ctx): InternalApi {
  const headers: Record<string, string> = { "content-type": "application/json", "x-coach-id": c.get("coachId") };
  for (const h of ["authorization", "x-dev-user-id"]) {
    const v = c.req.header(h);
    if (v) headers[h] = v;
  }
  return caller(app, headers);
}

/** Same, for work started outside a request of the user (WhatsApp commands, automations). */
export function internalApiFor(app: FetchApp, deps: Deps, userId: string, coachId: string): InternalApi {
  return caller(app, { "content-type": "application/json", "x-coach-id": coachId, "x-internal-auth": internalToken(deps.env, userId) });
}
