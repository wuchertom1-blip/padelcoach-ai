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
  cancelFreeHours?: number;
  bookingHoldMinutes?: number;
  bookingHorizonDays?: number;
  remindersEnabled?: boolean;
  stripeChargesEnabled?: boolean;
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

// ---- Phase 2: booking, payments, student space

export interface PublicCoachDto {
  coach: {
    displayName: string;
    slug: string;
    timezone: string;
    cancelFreeHours: number;
    bookingHorizonDays: number;
    minNoticeMinutes: number;
    onlinePayment: boolean;
  };
  centers: { id: string; name: string; address: string; color: string; paymentRule: PaymentRule }[];
  sessionTypes: {
    id: string;
    name: string;
    description: string;
    level: string | null;
    durationMinutes: number;
    minStudents: number;
    maxStudents: number;
    color: string | null;
    prices: { centerId: string; priceCents: number }[];
  }[];
}

export interface PublicSlotsDto {
  slots: { centerId: string; startsAt: string; endsAt: string }[];
  lessons: { lessonId: string; centerId: string; sessionTypeId: string; startsAt: string; endsAt: string; seatsLeft: number }[];
}

export interface BookingResultDto {
  bookingId: string;
  lessonId: string;
  status: "booked" | "pending_payment";
  paymentMode: "in_app" | "on_site";
  checkoutUrl: string | null;
  manageToken: string;
}

export interface ManagedBookingDto {
  id: string;
  coach: { name: string; slug: string; timezone: string };
  lesson: { sessionName: string; centerName: string; centerAddress: string; startsAt: string; endsAt: string; status: string };
  student: { firstName: string };
  status: "pending_payment" | "booked" | "cancelled" | "attended" | "no_show";
  paymentMode: "in_app" | "on_site";
  paymentStatus: "pending" | "paid" | "refunded" | "waived";
  priceCents: number;
  holdExpiresAt: string | null;
  lateCancel: boolean;
  cancellation: { possible: boolean; free: boolean; deadline: string; freeHours: number };
}

export interface StudentContact {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
}

export interface LessonBookingDto {
  id: string;
  studentId: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  status: "pending_payment" | "booked" | "cancelled" | "attended" | "no_show";
  paymentMode: "in_app" | "on_site";
  paymentStatus: "pending" | "paid" | "refunded" | "waived";
  priceCents: number;
  lateCancel: boolean;
  cancelledBy: string | null;
  source: string;
  paidWith: string | null;
}

export interface LessonDetailDto extends LessonDto {
  centerName: string;
  sessionName: string;
  minStudents: number;
  maxStudents: number;
  createdBy: string;
  cancelReason: string | null;
  bookings: LessonBookingDto[];
}

export interface DueDto {
  bookingId: string;
  priceCents: number;
  status: string;
  lateCancel: boolean;
  studentId: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  lessonId: string;
  startsAt: string;
  centerName: string;
  sessionName: string;
}

export interface PaymentsMonthDto {
  month: string;
  totalCents: number;
  payments: {
    id: string;
    provider: string;
    amountCents: number;
    platformFeeCents: number;
    status: string;
    paidAt: string | null;
    firstName: string | null;
    lastName: string | null;
    sessionName: string | null;
    startsAt: string | null;
  }[];
}

export interface StudentBookingDto {
  id: string;
  status: ManagedBookingDto["status"];
  paymentMode: "in_app" | "on_site";
  paymentStatus: ManagedBookingDto["paymentStatus"];
  priceCents: number;
  manageToken: string;
  lesson?: { startsAt: string; endsAt: string; status: string; centerName: string; centerAddress: string; sessionName: string; coachName: string; coachSlug: string };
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

  async function request<T>(method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<T> {
    const headers: Record<string, string> = { "content-type": "application/json", ...extra };
    const token = opts.getToken ? await opts.getToken() : null;
    if (token) headers.authorization = `Bearer ${token}`;
    else if (opts.devUserId) headers["x-dev-user-id"] = opts.devUserId;
    if (opts.coachId && path.startsWith("/v1/")) headers["x-coach-id"] = opts.coachId;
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

    // Coach: bookings and payments
    lesson: (id: string) => request<LessonDetailDto>("GET", `/v1/lessons/${id}`),
    cancelLesson: (id: string, reason?: string) => request<{ cancelledBookings: number }>("POST", `/v1/lessons/${id}/cancel`, { reason }),
    addStudentToLesson: (lessonId: string, studentId: string) => request<{ id: string }>("POST", `/v1/lessons/${lessonId}/bookings`, { studentId }),
    cancelBookingAsCoach: (id: string) => request<{ refunded: boolean }>("POST", `/v1/bookings/${id}/cancel`),
    setAttendance: (id: string, status: "booked" | "attended" | "no_show") => request<{ id: string; status: string }>("PATCH", `/v1/bookings/${id}`, { status }),
    markPaid: (id: string, method: "cash" | "card_on_site" | "transfer") => request<{ id: string }>("POST", `/v1/bookings/${id}/mark-paid`, { method }),
    markUnpaid: (id: string) => request<{ id: string }>("POST", `/v1/bookings/${id}/mark-unpaid`),
    bookingLink: (id: string) => request<{ url: string }>("GET", `/v1/bookings/${id}/link`),
    paymentsDue: () => request<DueDto[]>("GET", "/v1/payments/due"),
    paymentsMonth: (month?: string) => request<PaymentsMonthDto>("GET", `/v1/payments${month ? `?month=${month}` : ""}`),
    stripeStatus: () => request<{ provider: string; connected: boolean; chargesEnabled: boolean; platformFeeBp: number }>("GET", "/v1/payments/stripe"),
    stripeOnboarding: () => request<{ url: string }>("POST", "/v1/payments/stripe/onboarding"),

    // Student space
    myBookings: () => request<StudentBookingDto[]>("GET", "/v1/student/bookings"),

    // Public (no account)
    publicCoach: (slug: string) => request<PublicCoachDto>("GET", `/public/coaches/${encodeURIComponent(slug)}`),
    publicSlots: (slug: string, q: { from: string; to: string; sessionTypeId: string; centerId?: string }) =>
      request<PublicSlotsDto>(
        "GET",
        `/public/coaches/${encodeURIComponent(slug)}/slots?${range(q.from, q.to)}&sessionTypeId=${q.sessionTypeId}${q.centerId ? `&centerId=${q.centerId}` : ""}`,
      ),
    publicBook: (
      slug: string,
      input: {
        sessionTypeId: string;
        centerId: string;
        startsAt: string;
        lessonId?: string;
        student: StudentContact;
        paymentChoice?: "in_app" | "on_site";
        consent: true;
        whatsappConsent?: boolean;
      },
      idempotencyKey: string,
    ) => request<BookingResultDto>("POST", `/public/coaches/${encodeURIComponent(slug)}/bookings`, input, { "idempotency-key": idempotencyKey }),
    joinWaitlist: (slug: string, input: { sessionTypeId: string; centerId: string | null; day: string; student: StudentContact; consent: true }) =>
      request<{ id: string }>("POST", `/public/coaches/${encodeURIComponent(slug)}/waitlist`, input),
    managedBooking: (token: string) => request<ManagedBookingDto>("GET", `/public/bookings/${encodeURIComponent(token)}`),
    cancelManagedBooking: (token: string) =>
      request<{ alreadyCancelled: boolean; late: boolean; refunded: boolean }>("POST", `/public/bookings/${encodeURIComponent(token)}/cancel`),
    payManagedBooking: (token: string) => request<{ checkoutUrl: string }>("POST", `/public/bookings/${encodeURIComponent(token)}/pay`),
    icsUrl: (token: string) => `${opts.baseUrl.replace(/\/$/, "")}/public/bookings/${encodeURIComponent(token)}/ics`,
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
