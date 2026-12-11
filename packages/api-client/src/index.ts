import type { AutomationInput, AvailabilityWindow, CenterInput, CustomAgentInput, FreeSlot, PaymentRule, SessionTypeInput } from "@padelcoach/core";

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
  nextLessonAt?: string | null;
  email?: string | null;
  phone?: string | null;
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
  /** Still owed after the lesson and payable online (payment request from the coach). */
  debtPayableOnline?: boolean;
  cancellation: { possible: boolean; free: boolean; deadline: string; freeHours: number };
  coachNote: { comment: string; tipUrl: string | null; sharedAt: string; ratings: { category: string; rating: number }[] } | null;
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

export interface LessonDetailDto extends Omit<LessonDto, "notes"> {
  notes: string;
  reports: (LessonNoteDto & { studentId: string })[];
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

// ---- Phase 3: coaching follow-up

export interface SkillCategoryDto {
  id: string;
  name: string;
  position: number;
}

export interface RatingDto {
  categoryId: string;
  rating: number;
}

export interface LessonNoteDto {
  id: string;
  studentId?: string;
  lessonId?: string;
  comment: string;
  visibility: "private" | "shared";
  tipUrl: string | null;
  updatedAt?: string;
  startsAt?: string;
  sessionName?: string;
  ratings: RatingDto[];
}

export interface PlannedSessionDto {
  id: string;
  position: number;
  title: string;
  categoryIds: string[];
  lessonId: string | null;
  doneAt: string | null;
}

export interface TrainingPlanDto {
  id: string;
  title: string;
  shared: boolean;
  createdAt: string;
  sessions: PlannedSessionDto[];
}

export interface GoalDto {
  id: string;
  title: string;
  dueDate: string | null;
  achievedAt: string | null;
  shared?: boolean;
}

export interface CategoryProgressDto {
  categoryId: string;
  current: number;
  start: number;
  count: number;
  lastAt: string;
  timeline: { month: string; average: number }[];
}

export interface StudentStatsDto {
  lessonsDone: number;
  upcoming: number;
  noShows: number;
  studentCancellations: number;
  cancellationRate: number;
  firstLessonAt: string | null;
  lastLessonAt: string | null;
  seniorityDays: number;
  lessonsPerMonth: number;
  paidCents: number;
  dueCents: number;
  perMonth: { month: string; count: number }[];
}

export interface StudentFileDto {
  student: {
    id: string;
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
    hasAccount: boolean;
    level: number | null;
    dominantHand: "right" | "left" | null;
    side: "drive" | "backhand" | "both" | null;
    goals: string;
    privateNotes: string;
    whatsappConsentAt: string | null;
    since: string;
    archivedAt: string | null;
    timezone: string;
  };
  history: {
    bookingId: string;
    status: string;
    paymentStatus: string;
    paymentMode: string;
    priceCents: number;
    lateCancel: boolean;
    cancelledBy: string | null;
    lessonId: string;
    startsAt: string;
    endsAt: string;
    lessonStatus: string;
    centerName: string;
    centerColor: string;
    sessionName: string;
    noteId: string | null;
    noteVisibility: "private" | "shared" | null;
  }[];
  notes: LessonNoteDto[];
  categories: (SkillCategoryDto & { archivedAt: string | null })[];
  plans: TrainingPlanDto[];
  goals: GoalDto[];
  stats: StudentStatsDto;
  progress: CategoryProgressDto[];
}

export interface StudentInputDto {
  firstName: string;
  lastName?: string;
  email?: string | null;
  phone?: string | null;
  level?: number | null;
  dominantHand?: "right" | "left" | null;
  side?: "drive" | "backhand" | "both" | null;
  goals?: string;
  privateNotes?: string;
}

export interface RevenueDto {
  from: string;
  to: string;
  collectedCents: number;
  dueCents: number;
  upcomingCents: number;
  centers: { centerId: string | null; collectedCents: number; dueCents: number; upcomingCents: number }[];
}

export interface DashboardDto {
  timezone: string;
  centers: { id: string; name: string; color: string }[];
  week: RevenueDto;
  month: RevenueDto;
  fillRate: { availableMinutes: number; bookedMinutes: number; rate: number; from: string; to: string };
  activeStudents: number;
  inactiveStudents: {
    id: string;
    firstName: string;
    lastName: string;
    phone: string | null;
    whatsappConsent: boolean;
    lastLessonAt: string;
    daysSince: number;
    suggestion: string;
  }[];
  today: {
    id: string;
    startsAt: string;
    endsAt: string;
    status: string;
    courtStatus: string;
    centerName: string;
    centerColor: string;
    sessionName: string;
    students: { firstName: string; lastName: string; paymentStatus: string }[];
  }[];
  courtsToBook: { id: string; startsAt: string; centerName: string }[];
}

export interface StudentProgressDto {
  coach: { displayName: string; slug: string };
  categories: { id: string; name: string }[];
  notes: (LessonNoteDto & { sharedAt: string })[];
  progress: CategoryProgressDto[];
  plans: TrainingPlanDto[];
  goals: GoalDto[];
}

// ---- Phase 4: AI chat

export type AiCard =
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
  | { type: "payments"; totalCents: number; items: { bookingId: string; studentName: string; amountCents: number; startsAt: string; sessionName: string }[] }
  | { type: "export"; from: string; to: string; rows: number; totalCents: number }
  | { type: "image"; url: string; format: "story" | "post"; caption: string; count: number };

export type AiAgent = "orchestrator" | "planning" | "coach" | "admin" | "communication" | "custom";

export interface AiMessageDto {
  id: string;
  role: "user" | "assistant";
  agent: AiAgent | null;
  text: string;
  cards: AiCard[];
  viaVoice?: boolean;
  createdAt: string;
}

export interface AiConversationDto {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiChatResult {
  conversationId: string;
  message: AiMessageDto;
}

export interface AiChatHandlers {
  onAgent?: (agent: AiAgent) => void;
  onDelta?: (text: string) => void;
  onCard?: (card: AiCard) => void;
}

export type AiActionCard = Extract<AiCard, { type: "action" }>;

export interface AiJournalEntry extends AiActionCard {
  agent: AiAgent;
  tool: string;
  autoExecuted: boolean;
  conversationId: string | null;
  decidedByName: string | null;
  createdAt: string;
  executedAt: string | null;
  undoneAt: string | null;
}

export interface AiSettingsDto {
  provider: string;
  autoMode: boolean;
  monthlyBudgetCents: number;
  sharePrivateNotes: boolean;
  usage: { month: string; requests: number; inputTokens: number; outputTokens: number; costCents: number };
}

/** Splits a server-sent-events buffer into complete events; returns the unfinished tail. */
export function parseSse(buffer: string, emit: (event: string, data: string) => void): string {
  const parts = buffer.split(/\r?\n\r?\n/);
  const rest = parts.pop() ?? "";
  for (const part of parts) {
    let event = "message";
    const data: string[] = [];
    for (const line of part.split(/\r?\n/)) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    if (data.length) emit(event, data.join("\n"));
  }
  return rest;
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


// ---- Phase 5: WhatsApp

export interface WhatsAppStatusDto {
  connected: boolean;
  sandbox: boolean;
  displayPhone: string | null;
  coexistence: boolean;
  historyRequestedAt: string | null;
  embeddedSignup: { appId: string; configId: string; version: string } | null;
  settings: {
    replyMode: "draft" | "auto";
    voiceReply: "never" | "always" | "when_voice";
    ownerPhone: string | null;
    autoThreshold: number;
    historyRetentionDays: number;
    voiceId: string | null;
    voiceCloneConsent: boolean;
  };
  learning: { decided: number; pending: number; validationRate: number | null; suggestAuto: boolean };
  escalated: number;
}

export interface WaConversationDto {
  id: string;
  waId: string;
  name: string;
  studentId: string | null;
  lastText: string;
  lastMessageAt: string;
  windowOpen: boolean;
  escalated: { at: string; reason: string } | null;
  unread: number;
  drafts: number;
}

export interface WaMessageDto {
  id: string;
  direction: "in" | "out";
  kind: "text" | "audio" | "reply" | "list" | "buttons" | "template";
  text: string;
  payload: { rows?: { id: string; title: string; description?: string }[]; button?: string; id?: string; name?: string } | null;
  status: "received" | "draft" | "sent" | "edited" | "rejected" | "failed";
  author: "student" | "agent" | "coach" | "system";
  viaVoice: boolean;
  originalText?: string | null;
  createdAt: string;
}

export interface WaConversationDetailDto {
  id: string;
  waId: string;
  name: string;
  studentId: string | null;
  windowOpen: boolean;
  escalated: { at: string; reason: string } | null;
  messages: WaMessageDto[];
}

export interface StyleProfileDto {
  address: "tu" | "vous";
  familiarity: number;
  emojis: string[];
  emojiRate: number;
  avgWords: number;
  greetings: string[];
  signoffs: string[];
  expressions: string[];
  quietHours: number[];
  faq: Record<string, string>;
  notes: string;
  sampleSize: number;
}

export interface WaStyleDto {
  profile: StyleProfileDto;
  description: string[];
  learnt: boolean;
  examples: number;
  liveExamples: number;
  imports: { source: string; messages: number; pairs: number; createdAt: string }[];
}

export interface WaGroupDto {
  id: string;
  groupId: string;
  subject: string;
  inviteLink: string | null;
  centerId: string | null;
  centerName: string | null;
  createdAt: string;
}

export interface AutomationDto {
  id: string;
  name: string;
  templateKey: string | null;
  trigger: AutomationInput["trigger"];
  triggerLabel: string;
  conditions: AutomationInput["conditions"];
  action: AutomationInput["action"];
  requireApproval: boolean;
  enabled: boolean;
  createdAt: string;
}

export interface AutomationRunDto {
  id: string;
  automationId: string;
  automationName: string;
  studentName: string | null;
  status: "done" | "proposed" | "failed" | "cancelled";
  channel: string | null;
  preview: string;
  error: string | null;
  createdAt: string;
}

export interface CustomAgentDto extends CustomAgentInput {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export interface BillingStatusDto {
  status: "trialing" | "active" | "past_due" | "canceled" | "incomplete" | "unpaid" | "paused";
  trialEndsAt: string;
  trialDaysLeft: number;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  hasSubscription: boolean;
  access: "full" | "read_only";
  priceLabel: string;
}

export interface OnboardingDto {
  steps: { key: string; done: boolean; href: string; optional: boolean }[];
  bookingUrl: string;
  progress: number;
  done: boolean;
  dismissed: boolean;
}

export interface InstagramStatusDto {
  connected: boolean;
  username: string | null;
  pageName: string | null;
  sandbox: boolean;
  brandColor: string;
  caption: string;
}

export interface SlotsVisualDto {
  id: string;
  url: string;
  caption: string;
  count: number;
}

export interface CourtTaskDto {
  id: string;
  startsAt: string;
  endsAt: string;
  courtStatus: "to_book" | "requested";
  courtMode: "club_provided" | "notify_club" | "playtomic_assist" | "api";
  centerId: string;
  centerName: string;
  requestedAt: string | null;
  playtomicUrl: string;
}

export interface BroadcastRuleDto {
  id: string;
  channel: "whatsapp_group" | "instagram_story" | "instagram_post";
  waGroupId: string | null;
  centerId: string | null;
  sessionTypeId: string | null;
  weekday: number;
  time: string;
  horizonDays: number;
  requireApproval: boolean;
  skipIfEmpty: boolean;
  followupWeekday: number | null;
  enabled: boolean;
}

export interface BroadcastDto {
  id: string;
  ruleId: string | null;
  channel: string;
  target: string;
  text: string;
  mediaUrl: string | null;
  status: "proposed" | "sent" | "cancelled" | "skipped" | "failed";
  error: string | null;
  createdAt: string;
  sentAt: string | null;
}

export function createApiClient(opts: ApiClientOptions) {
  const f = opts.fetchImpl ?? fetch;

  async function send(method: string, path: string, body?: unknown, extra: Record<string, string> = {}, signal?: AbortSignal, fetcher: typeof fetch = f) {
    const headers: Record<string, string> = { "content-type": "application/json", ...extra };
    const token = opts.getToken ? await opts.getToken() : null;
    if (token) headers.authorization = `Bearer ${token}`;
    else if (opts.devUserId) headers["x-dev-user-id"] = opts.devUserId;
    if (opts.coachId && path.startsWith("/v1/")) headers["x-coach-id"] = opts.coachId;
    return fetcher(`${opts.baseUrl.replace(/\/$/, "")}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  }

  async function failure(res: Response): Promise<never> {
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, json?.error ?? `Erreur ${res.status}`, json?.details);
  }

  /**
   * One chat turn, streamed when the platform's fetch exposes the response body
   * (web; on iOS/Android pass expo/fetch as streamFetch). Otherwise the events arrive at the end.
   */
  async function chat(
    input: { conversationId?: string | null; customAgentId?: string | null; text: string; viaVoice?: boolean },
    handlers: AiChatHandlers = {},
    signal?: AbortSignal,
    streamFetch?: typeof fetch,
  ): Promise<AiChatResult> {
    const res = await send("POST", "/v1/ai/chat", input, { accept: "text/event-stream" }, signal, streamFetch ?? f);
    if (!res.ok) return failure(res);
    let result: AiChatResult | null = null;
    let error: ApiError | null = null;
    const emit = (event: string, data: string) => {
      const payload = JSON.parse(data);
      if (event === "agent") handlers.onAgent?.(payload.agent);
      else if (event === "delta") handlers.onDelta?.(payload.text);
      else if (event === "card") handlers.onCard?.(payload);
      else if (event === "done") result = payload;
      else if (event === "error") error = new ApiError(payload.status ?? 500, payload.error);
    };
    const reader = res.body && typeof res.body.getReader === "function" ? res.body.getReader() : null;
    if (reader) {
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer = parseSse(buffer + decoder.decode(value, { stream: true }), emit);
      }
      parseSse(`${buffer}\n\n`, emit);
    } else {
      parseSse(`${await res.text()}\n\n`, emit);
    }
    if (error) throw error;
    if (!result) throw new ApiError(500, "Réponse interrompue");
    return result;
  }

  async function request<T>(method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<T> {
    const res = await send(method, path, body, extra);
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

    // Phase 3: student file, reports, plans, goals, dashboard
    student: (id: string) => request<StudentFileDto>("GET", `/v1/students/${id}`),
    createStudent: (input: StudentInputDto) => request<{ id: string }>("POST", "/v1/students", input),
    updateStudent: (id: string, input: Partial<StudentInputDto> & { archived?: boolean }) => request<{ id: string }>("PATCH", `/v1/students/${id}`, input),
    saveNote: (lessonId: string, studentId: string, input: { comment: string; visibility: "private" | "shared"; tipUrl: string | null; ratings: RatingDto[] }) =>
      request<LessonNoteDto>("PUT", `/v1/lessons/${lessonId}/notes/${studentId}`, input),
    deleteNote: (lessonId: string, studentId: string) => request<void>("DELETE", `/v1/lessons/${lessonId}/notes/${studentId}`),
    listCategories: () => request<SkillCategoryDto[]>("GET", "/v1/skill-categories"),
    createCategory: (name: string) => request<SkillCategoryDto>("POST", "/v1/skill-categories", { name }),
    renameCategory: (id: string, name: string) => request<SkillCategoryDto>("PATCH", `/v1/skill-categories/${id}`, { name }),
    archiveCategory: (id: string) => request<void>("DELETE", `/v1/skill-categories/${id}`),
    reorderCategories: (ids: string[]) => request<void>("PUT", "/v1/skill-categories/order", ids),
    createPlan: (studentId: string, input: { title: string; shared?: boolean; sessions: { title: string; categoryIds: string[] }[] }) =>
      request<TrainingPlanDto>("POST", `/v1/students/${studentId}/plans`, input),
    updatePlan: (id: string, input: { title?: string; shared?: boolean; archived?: boolean }) => request<{ ok: true }>("PATCH", `/v1/plans/${id}`, input),
    addPlannedSession: (planId: string, input: { title: string; categoryIds: string[] }) => request<PlannedSessionDto>("POST", `/v1/plans/${planId}/sessions`, input),
    updatePlannedSession: (id: string, input: { title?: string; categoryIds?: string[]; position?: number; done?: boolean; lessonId?: string | null }) =>
      request<PlannedSessionDto>("PATCH", `/v1/planned-sessions/${id}`, input),
    deletePlannedSession: (id: string) => request<void>("DELETE", `/v1/planned-sessions/${id}`),
    createGoal: (studentId: string, input: { title: string; dueDate: string | null; shared?: boolean }) => request<GoalDto>("POST", `/v1/students/${studentId}/goals`, input),
    updateGoal: (id: string, input: { title?: string; dueDate?: string | null; shared?: boolean; achieved?: boolean }) => request<GoalDto>("PATCH", `/v1/goals/${id}`, input),
    deleteGoal: (id: string) => request<void>("DELETE", `/v1/goals/${id}`),
    dashboard: () => request<DashboardDto>("GET", "/v1/dashboard"),
    myProgress: () => request<StudentProgressDto[]>("GET", "/v1/student/progress"),

    // Phase 4: AI chat
    aiChat: chat,
    aiConversations: () => request<AiConversationDto[]>("GET", "/v1/ai/conversations"),
    aiConversation: (id: string) => request<AiConversationDto & { messages: AiMessageDto[] }>("GET", `/v1/ai/conversations/${id}`),
    deleteAiConversation: (id: string) => request<{ ok: true }>("DELETE", `/v1/ai/conversations/${id}`),
    confirmAiAction: (id: string) => request<AiActionCard>("POST", `/v1/ai/actions/${id}/confirm`),
    cancelAiAction: (id: string) => request<AiActionCard>("POST", `/v1/ai/actions/${id}/cancel`),
    undoAiAction: (id: string) => request<AiActionCard>("POST", `/v1/ai/actions/${id}/undo`),
    aiJournal: () => request<AiJournalEntry[]>("GET", "/v1/ai/actions"),
    aiSettings: () => request<AiSettingsDto>("GET", "/v1/ai/settings"),
    updateAiSettings: (input: { autoMode?: boolean; monthlyBudgetCents?: number; sharePrivateNotes?: boolean }) =>
      request<{ ok: true }>("PATCH", "/v1/ai/settings", input),
    accountingCsv: async (from: string, to: string) => {
      const res = await send("GET", `/v1/payments/export?from=${from}&to=${to}`);
      if (!res.ok) return failure(res);
      return res.text();
    },

    // WhatsApp
    whatsapp: () => request<WhatsAppStatusDto>("GET", "/v1/whatsapp"),
    connectWhatsApp: (
      input:
        | { mode: "sandbox" }
        | { mode: "embedded"; code: string; phoneNumberId: string; wabaId: string; displayPhone?: string; coexistence?: boolean }
        | { mode: "token"; accessToken: string; phoneNumberId: string; wabaId?: string | null; displayPhone?: string },
    ) => request<{ connected: true; displayPhone: string }>("POST", "/v1/whatsapp/connect", input),
    disconnectWhatsApp: () => request<void>("DELETE", "/v1/whatsapp/connect"),
    updateWhatsAppSettings: (input: Partial<Omit<WhatsAppStatusDto["settings"], "ownerPhone" | "voiceId">> & { ownerPhone?: string | null; voiceId?: string | null }) =>
      request<{ ok: true }>("PATCH", "/v1/whatsapp/settings", input),
    waTemplates: () => request<{ name: string; body: string; params: string[] }[]>("GET", "/v1/whatsapp/templates"),
    waConversations: () => request<WaConversationDto[]>("GET", "/v1/whatsapp/conversations"),
    waConversation: (id: string) => request<WaConversationDetailDto>("GET", `/v1/whatsapp/conversations/${id}`),
    waSend: (id: string, text: string) => request<{ id: string; status: string }>("POST", `/v1/whatsapp/conversations/${id}/messages`, { text }),
    waResolve: (id: string) => request<{ ok: true }>("POST", `/v1/whatsapp/conversations/${id}/resolve`),
    waApprove: (messageId: string, text?: string) => request<{ ok: true; status: string }>("POST", `/v1/whatsapp/messages/${messageId}/approve`, { text }),
    waReject: (messageId: string) => request<{ ok: true }>("POST", `/v1/whatsapp/messages/${messageId}/reject`),
    waStyle: () => request<WaStyleDto>("GET", "/v1/whatsapp/style"),
    updateWaStyle: (input: Partial<Pick<StyleProfileDto, "address" | "emojis" | "greetings" | "signoffs" | "notes" | "faq">>) =>
      request<{ profile: StyleProfileDto; description: string[] }>("PUT", "/v1/whatsapp/style", input),
    waImportHistory: (input: { text?: string; zipBase64?: string; coachName?: string; consent: true }) =>
      request<{ messages: number; pairs: number; description: string[] } | { needsCoachName: true; authors: { name: string; count: number }[] }>(
        "POST",
        "/v1/whatsapp/history/import",
        input,
      ),
    waGroups: () => request<WaGroupDto[]>("GET", "/v1/whatsapp/groups"),
    createWaGroup: (input: { subject: string; centerId?: string | null }) => request<WaGroupDto>("POST", "/v1/whatsapp/groups", input),
    postToWaGroup: (id: string, input: { text: string; pin?: boolean }) => request<{ id: string }>("POST", `/v1/whatsapp/groups/${id}/messages`, input),
    broadcastRules: () => request<BroadcastRuleDto[]>("GET", "/v1/broadcast-rules"),
    createBroadcastRule: (input: Partial<Omit<BroadcastRuleDto, "id">> & { weekday: number; time: string }) =>
      request<BroadcastRuleDto>("POST", "/v1/broadcast-rules", input),
    updateBroadcastRule: (id: string, input: Partial<Omit<BroadcastRuleDto, "id">>) => request<BroadcastRuleDto>("PATCH", `/v1/broadcast-rules/${id}`, input),
    deleteBroadcastRule: (id: string) => request<void>("DELETE", `/v1/broadcast-rules/${id}`),
    broadcasts: () => request<BroadcastDto[]>("GET", "/v1/broadcasts"),
    previewBroadcast: (input: { horizonDays?: number; centerId?: string | null; followup?: boolean }) =>
      request<{ text: string | null; count: number }>("POST", "/v1/broadcasts/preview", input),
    sendBroadcast: (id: string, text?: string) => request<BroadcastDto>("POST", `/v1/broadcasts/${id}/send`, { text }),
    cancelBroadcast: (id: string) => request<{ ok: true }>("POST", `/v1/broadcasts/${id}/cancel`),

    automationTemplates: () =>
      request<{ automations: (AutomationInput & { templateKey: string; description: string; triggerLabel: string })[]; placeholders: string[] }>("GET", "/v1/automations/templates"),
    automations: () => request<AutomationDto[]>("GET", "/v1/automations"),
    createAutomation: (input: Partial<AutomationInput> & { templateKey?: string | null }) => request<AutomationDto>("POST", "/v1/automations", input),
    updateAutomation: (id: string, input: Partial<AutomationInput>) => request<AutomationDto>("PATCH", `/v1/automations/${id}`, input),
    deleteAutomation: (id: string) => request<void>("DELETE", `/v1/automations/${id}`),
    automationRuns: () => request<AutomationRunDto[]>("GET", "/v1/automation-runs"),
    approveAutomationRun: (id: string, text?: string) => request<{ id: string; status: string; channel: string | null; error: string | null }>("POST", `/v1/automation-runs/${id}/approve`, { text }),
    cancelAutomationRun: (id: string) => request<{ ok: true }>("POST", `/v1/automation-runs/${id}/cancel`),
    runAutomationsNow: () => request<{ runs: number; proposed: number; failed: number }>("POST", "/v1/automations/run"),
    setReviewUrl: (reviewUrl: string | null) => request<{ reviewUrl: string | null }>("PATCH", "/v1/coach/review-url", { reviewUrl }),
    agentTemplates: () =>
      request<{ agents: (CustomAgentInput & { templateKey: string; description: string })[]; tools: { app: string[]; student: string[] } }>("GET", "/v1/agents/templates"),
    customAgents: () => request<CustomAgentDto[]>("GET", "/v1/agents"),
    createCustomAgent: (input: Partial<CustomAgentInput> & { templateKey?: string | null }) => request<CustomAgentDto>("POST", "/v1/agents", input),
    updateCustomAgent: (id: string, input: Partial<CustomAgentInput>) => request<CustomAgentDto>("PATCH", `/v1/agents/${id}`, input),
    deleteCustomAgent: (id: string) => request<void>("DELETE", `/v1/agents/${id}`),

    billing: () => request<BillingStatusDto>("GET", "/v1/billing"),
    billingCheckout: () => request<{ url: string }>("POST", "/v1/billing/checkout"),
    billingPortal: () => request<{ url: string }>("POST", "/v1/billing/portal"),
    onboarding: () => request<OnboardingDto>("GET", "/v1/onboarding"),
    dismissOnboarding: () => request<{ ok: true }>("POST", "/v1/onboarding/dismiss"),

    instagram: () => request<InstagramStatusDto>("GET", "/v1/instagram"),
    connectInstagram: () => request<{ connected?: true; url?: string }>("POST", "/v1/instagram/connect"),
    disconnectInstagram: () => request<void>("DELETE", "/v1/instagram/connect"),
    instagramSettings: (input: { brandColor?: string; caption?: string }) => request<{ ok: true }>("PATCH", "/v1/instagram/settings", input),
    slotsVisual: (input: { format: "story" | "post"; horizonDays?: number; centerId?: string | null }) =>
      request<SlotsVisualDto>("POST", "/v1/instagram/visual", input),
    instagramDraft: (input: { format: "story" | "post"; horizonDays?: number; mediaId?: string | null; caption?: string; publishNow?: boolean }) =>
      request<BroadcastDto>("POST", "/v1/instagram/drafts", input),
    courtTasks: () => request<CourtTaskDto[]>("GET", "/v1/courts/pending"),
    setCourt: (lessonId: string, input: { status: "to_book" | "requested" | "booked" | "not_needed"; reference?: string | null }) =>
      request<{ id: string; courtStatus: string }>("POST", `/v1/lessons/${lessonId}/court`, input),
    waSandbox: (input: { from: string; name?: string; text: string; replyId?: string; replyTitle?: string; voice?: boolean }) =>
      request<{ conversationId: string | null; messages: WaMessageDto[] }>("POST", "/v1/whatsapp/sandbox/inbound", input),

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
