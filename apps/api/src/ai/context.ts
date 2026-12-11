import { HTTPException } from "hono/http-exception";
import { DateTime } from "luxon";
import type { z } from "zod";
import type { Deps } from "../context.js";
import { type Tx, asUser } from "../db.js";

/** What the chat shows under a message. Same shapes in @padelcoach/api-client. */
export type Card =
  | {
      type: "action";
      actionId: string;
      status: "proposed" | "executed" | "cancelled" | "failed" | "undone";
      summary: string;
      details: { label: string; value: string }[];
      sensitive: boolean;
      undoable: boolean;
      error?: string | null;
    }
  | { type: "agenda"; title: string; items: { id: string; startsAt: string; endsAt: string; title: string; subtitle: string; color: string | null }[] }
  | {
      type: "student";
      studentId: string;
      name: string;
      level: number | null;
      lessonCount: number;
      lastLessonAt: string | null;
      topCategories: { name: string; average: number }[];
      recentWork: { date: string; worked: string }[];
    }
  | { type: "chart"; title: string; unit: string; points: { label: string; value: number }[] }
  | {
      type: "payments";
      totalCents: number;
      items: { bookingId: string; studentName: string; amountCents: number; startsAt: string; sessionName: string }[];
    }
  | { type: "export"; from: string; to: string; rows: number; totalCents: number }
  | { type: "image"; url: string; format: "story" | "post"; caption: string; count: number };

/** Calls the API itself with the caller's credentials: an agent has exactly the rights of the coach. */
export type InternalApi = <T = any>(method: string, path: string, body?: unknown) => Promise<T>;

export interface ToolCtx {
  deps: Deps;
  api: InternalApi;
  userId: string;
  coachId: string;
  coachName: string;
  zone: string;
  sharePrivateNotes: boolean;
  /** Runs queries as the user (RLS). */
  db<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

export function makeToolCtx(
  deps: Deps,
  api: InternalApi,
  who: { userId: string; coachId: string; coachName: string; zone: string; sharePrivateNotes: boolean },
): ToolCtx {
  return { deps, api, ...who, db: (fn) => asUser(deps.sql, who.userId, fn) };
}

/** A refusal the model can read and fix (unknown student, ambiguous name, conflict…). */
export class ToolError extends Error {}

export interface ToolResult {
  /** Compact data for the model. */
  data: unknown;
  cards?: Card[];
}

export interface Prepared {
  summary: string;
  details: { label: string; value: string }[];
  /** Resolved ids and values: exactly what execute() will do. Stored with the action. */
  plan: Record<string, unknown>;
  cards?: Card[];
}

export interface Executed {
  result: Record<string, unknown>;
  /** null: cannot be undone (an email was sent, money moved). */
  undo: Record<string, unknown> | null;
}

interface BaseTool<S extends z.ZodType> {
  name: string;
  agent: "planning" | "coach" | "admin" | "communication" | "automation";
  description: string;
  schema: S;
}

export interface ReadTool<S extends z.ZodType = z.ZodType> extends BaseTool<S> {
  kind: "read";
  run(ctx: ToolCtx, input: z.infer<S>): Promise<ToolResult>;
}

export interface WriteTool<S extends z.ZodType = z.ZodType> extends BaseTool<S> {
  kind: "write";
  /** Sends something to a student or touches money: always confirmed, even in automatic mode. */
  sensitive: boolean;
  prepare(ctx: ToolCtx, input: z.infer<S>): Promise<Prepared>;
  execute(ctx: ToolCtx, plan: Record<string, any>): Promise<Executed>;
  undo?(ctx: ToolCtx, undo: Record<string, any>): Promise<void>;
}

export type Tool = ReadTool | WriteTool;

// ---- Small helpers shared by the tools

export const localToIso = (date: string, time: string, zone: string): string => {
  const dt = DateTime.fromISO(`${date}T${time}`, { zone });
  if (!dt.isValid) throw new ToolError(`Date ou heure invalide : ${date} ${time}`);
  return dt.toISO()!;
};

export const dayRange = (from: string, to: string, zone: string): { from: string; to: string } => {
  const a = DateTime.fromISO(from, { zone }).startOf("day");
  const b = DateTime.fromISO(to, { zone }).endOf("day");
  if (!a.isValid || !b.isValid) throw new ToolError("Dates invalides (format AAAA-MM-JJ)");
  if (b < a) throw new ToolError("La date de fin est avant la date de début");
  return { from: a.toISO()!, to: b.toISO()! };
};

export const fmtDay = (iso: string, zone: string) => DateTime.fromISO(iso, { zone }).setLocale("fr").toFormat("cccc d LLLL");
export const fmtWhen = (iso: string, zone: string) => DateTime.fromISO(iso, { zone }).setLocale("fr").toFormat("cccc d LLLL 'à' HH'h'mm");
export const fmtDate = (ymd: string, zone: string) => DateTime.fromISO(ymd, { zone }).setLocale("fr").toFormat("d LLLL yyyy");

export const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function findStudent(ctx: ToolCtx, ref: string | null | undefined) {
  if (!ref) throw new ToolError("Quel élève ? Donne son prénom.");
  const rows = await ctx.db((tx) => tx`
    select s.id, s.first_name, s.last_name, s.email from coach_students cs join students s on s.id = cs.student_id
    where cs.coach_id = ${ctx.coachId} and cs.archived_at is null`);
  if (UUID.test(ref)) {
    const hit = rows.find((r) => r.id === ref);
    if (!hit) throw new ToolError("Élève introuvable");
    return hit as { id: string; firstName: string; lastName: string; email: string | null };
  }
  const q = norm(ref);
  const full = (r: (typeof rows)[number]) => norm(`${r.firstName} ${r.lastName}`);
  let hits = rows.filter((r) => full(r) === q);
  if (hits.length === 0) hits = rows.filter((r) => norm(r.firstName as string) === q || norm(r.lastName as string) === q);
  if (hits.length === 0) hits = rows.filter((r) => full(r).includes(q));
  if (hits.length === 0) throw new ToolError(`Aucun élève ne s'appelle « ${ref} ».`);
  if (hits.length > 1) {
    throw new ToolError(`Plusieurs élèves correspondent à « ${ref} » : ${hits.map((h) => `${h.firstName} ${h.lastName}`).join(", ")}. Lequel ?`);
  }
  return hits[0] as unknown as { id: string; firstName: string; lastName: string; email: string | null };
}

export async function findCenter(ctx: ToolCtx, ref: string | null | undefined) {
  const rows = await ctx.db((tx) => tx`
    select id, name, color, booking_platform, contact_email, contact_phone, contact_whatsapp
    from centers where coach_id = ${ctx.coachId} and archived_at is null order by created_at`);
  if (rows.length === 0) throw new ToolError("Aucun centre : ajoute d'abord un centre dans les réglages.");
  if (!ref) {
    if (rows.length === 1) return rows[0]!;
    throw new ToolError(`Dans quel centre ? ${rows.map((r) => r.name).join(", ")}.`);
  }
  if (UUID.test(ref)) {
    const hit = rows.find((r) => r.id === ref);
    if (hit) return hit;
  }
  const q = norm(ref);
  const words = q.split(/\s+/).filter((w) => w.length > 2 && !["club", "padel", "centre", "the"].includes(w));
  let hits = rows.filter((r) => norm(r.name as string) === q);
  if (hits.length === 0) hits = rows.filter((r) => norm(r.name as string).includes(q) || q.includes(norm(r.name as string)));
  if (hits.length === 0 && words.length) hits = rows.filter((r) => words.some((w) => norm(r.name as string).includes(w)));
  if (hits.length === 0) throw new ToolError(`Centre « ${ref} » inconnu. Tes centres : ${rows.map((r) => r.name).join(", ")}.`);
  if (hits.length > 1) throw new ToolError(`« ${ref} » peut désigner : ${hits.map((r) => r.name).join(", ")}. Lequel ?`);
  return hits[0]!;
}

export function httpMessage(err: unknown): string {
  if (err instanceof ToolError) return err.message;
  if (err instanceof HTTPException) return err.message;
  return err instanceof Error ? err.message : String(err);
}
