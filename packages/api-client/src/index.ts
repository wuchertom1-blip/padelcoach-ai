import type { AvailabilityWindow, CenterInput, FreeSlot, PaymentRule, SessionTypeInput } from "@padelcoach/core";

/**
 * Typed client for the PadelCoach API. Used by the app (iOS, Android, web), the e2e tests,
 * and later by the AI agents' tools, so every surface goes through the same endpoints.
 */

export interface Center extends CenterInput {
  id: string;
  archivedAt: string | null;
}

export interface SessionType extends Omit<SessionTypeInput, "prices"> {
  id: string;
  prices: { centerId: string; priceCents: number }[];
}

export interface AvailabilityRuleDto {
  id: string;
  centerId: string;
  weekdays: number[];
  startTime: string;
  endTime: string;
  validFrom: string;
  validUntil: string | null;
  intervalWeeks: number;
  sessionTypeIds: string[] | null;
}

export interface AvailabilityExceptionDto {
  id: string;
  kind: "closed" | "extra";
  centerId: string | null;
  startsAt: string;
  endsAt: string;
  reason: string;
}

export interface LessonDto {
  id: string;
  centerId: string;
  sessionTypeId: string;
  courtId: string | null;
  startsAt: string;
  endsAt: string;
  status: "scheduled" | "confirmed" | "completed" | "cancelled";
  courtStatus: "not_needed" | "to_book" | "requested" | "booked";
  notes: string;
  bookings?: { studentId: string; firstName: string; lastName: string; status: string; paymentStatus: string }[];
}

export interface AgendaDto {
  centers: { id: string; name: string; color: string; timezone: string; paymentRule: PaymentRule }[];
  sessionTypes: { id: string; name: string; color: string | null; durationMinutes: number; centerIds: string[] }[];
  windows: AvailabilityWindow[];
  lessons: (LessonDto & { bookedCount: number })[];
  externalEvents: { id: string; title: string; startsAt: string; endsAt: string }[];
}

export interface CoachDto {
  id: string;
  displayName: string;
  slug: string;
  timezone: string;
  defaultTravelMinutes: number;
  minNoticeMinutes: number;
  vatStatus: "franchise" | "vat";
  isOwner?: boolean;
}

export interface MeDto {
  userId: string;
  profile: { id: string; fullName: string; phone: string | null; locale: string } | null;
  coaches: CoachDto[];
}

export interface StudentDto {
  id: string;
  firstName: string;
  lastName: string;
  level: number | null;
  lessonCount: number;
  lastLessonAt: string | null;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  /** Returns the Supabase access token, or null. */
  getToken?: () => Promise<string | null> | string | null;
  /** Dev mode only: acts as this user without a token. */
  devUserId?: string | null;
  coachId?: string | null;
  fetchImpl?: typeof fetch;
}

export function createApiClient(opts: ApiClientOptions) {
  const f = opts.fetchImpl ?? fetch;

  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    const token = opts.getToken ? await opts.getToken() : null;
    if (token) headers.authorization = `Bearer ${token}`;
    else if (opts.devUserId) headers["x-dev-user-id"] = opts.devUserId;
    if (opts.coachId) headers["x-coach-id"] = opts.coachId;
    const res = await f(`${opts.baseUrl.replace(/\/$/, "")}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (!res.ok) throw new ApiError(res.status, json?.error ?? `Erreur ${res.status}`, json?.details);
    return json as T;
  }

  const range = (from: string, to: string) => `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;

  return {
    me: () => request<MeDto>("GET", "/v1/me"),
    createCoach: (input: { displayName: string; slug: string; timezone?: string }) => request<CoachDto>("POST", "/v1/coach", input),
    updateCoach: (input: Partial<Omit<CoachDto, "id" | "slug">>) => request<CoachDto>("PATCH", "/v1/coach", input),

    listCenters: () => request<Center[]>("GET", "/v1/centers"),
    createCenter: (input: Partial<CenterInput> & { name: string }) => request<Center>("POST", "/v1/centers", input),
    updateCenter: (id: string, input: Partial<CenterInput>) => request<Center>("PATCH", `/v1/centers/${id}`, input),
    archiveCenter: (id: string) => request<void>("DELETE", `/v1/centers/${id}`),
    listTravelTimes: () => request<{ centerAId: string; centerBId: string; minutes: number }[]>("GET", "/v1/travel-times"),
    setTravelTimes: (rows: { centerAId: string; centerBId: string; minutes: number }[]) =>
      request<{ centerAId: string; centerBId: string; minutes: number }[]>("PUT", "/v1/travel-times", rows),

    listSessionTypes: () => request<SessionType[]>("GET", "/v1/session-types"),
    createSessionType: (input: Partial<SessionTypeInput> & { name: string; durationMinutes: number }) =>
      request<SessionType>("POST", "/v1/session-types", input),
    updateSessionType: (id: string, input: Partial<SessionTypeInput> & { name: string; durationMinutes: number }) =>
      request<SessionType>("PUT", `/v1/session-types/${id}`, input),
    archiveSessionType: (id: string) => request<void>("DELETE", `/v1/session-types/${id}`),

    listRules: () => request<AvailabilityRuleDto[]>("GET", "/v1/availability-rules"),
    createRule: (input: Omit<AvailabilityRuleDto, "id" | "intervalWeeks" | "sessionTypeIds" | "validUntil"> & Partial<AvailabilityRuleDto>) =>
      request<AvailabilityRuleDto>("POST", "/v1/availability-rules", input),
    updateRule: (id: string, input: Omit<AvailabilityRuleDto, "id">) => request<AvailabilityRuleDto>("PUT", `/v1/availability-rules/${id}`, input),
    deleteRule: (id: string) => request<void>("DELETE", `/v1/availability-rules/${id}`),
    listExceptions: () => request<AvailabilityExceptionDto[]>("GET", "/v1/availability-exceptions"),
    createException: (input: Omit<AvailabilityExceptionDto, "id" | "reason"> & { reason?: string }) =>
      request<AvailabilityExceptionDto>("POST", "/v1/availability-exceptions", input),
    deleteException: (id: string) => request<void>("DELETE", `/v1/availability-exceptions/${id}`),

    agenda: (from: string, to: string) => request<AgendaDto>("GET", `/v1/agenda?${range(from, to)}`),
    slots: (q: { from: string; to: string; sessionTypeId: string; centerId?: string }) =>
      request<FreeSlot[]>(
        "GET",
        `/v1/slots?${range(q.from, q.to)}&sessionTypeId=${q.sessionTypeId}${q.centerId ? `&centerId=${q.centerId}` : ""}`,
      ),
    listLessons: (from: string, to: string) => request<LessonDto[]>("GET", `/v1/lessons?${range(from, to)}`),
    createLesson: (input: { centerId: string; sessionTypeId: string; startsAt: string; notes?: string }) =>
      request<LessonDto>("POST", "/v1/lessons", input),
    updateLesson: (id: string, input: Partial<Pick<LessonDto, "startsAt" | "endsAt" | "centerId" | "status" | "courtStatus" | "notes">>) =>
      request<LessonDto>("PATCH", `/v1/lessons/${id}`, input),

    auditLogs: () =>
      request<{ id: string; actorKind: string; action: string; entity: string; entityId: string | null; createdAt: string }[]>("GET", "/v1/audit-logs"),

    listStudents: () => request<StudentDto[]>("GET", "/v1/students"),

    googleStatus: () => request<{ connected: boolean; status?: string; updatedAt?: string }>("GET", "/v1/integrations/google"),
    googleConnect: () => request<{ url: string }>("POST", "/v1/integrations/google/connect"),
    googleSync: () => request<{ upserted: number; removed: number }>("POST", "/v1/integrations/google/sync"),
    googleDisconnect: () => request<void>("DELETE", "/v1/integrations/google"),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
