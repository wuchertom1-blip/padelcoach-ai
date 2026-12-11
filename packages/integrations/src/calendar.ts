/**
 * CalendarProvider: one interface for Google Calendar now, Outlook (Microsoft Graph) and iCloud (CalDAV) later.
 * The app never talks to a calendar API directly.
 */

export interface CalendarTokens {
  accessToken: string;
  refreshToken: string | null;
  /** Epoch ms. */
  expiresAt: number;
}

export interface CalendarEvent {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  /** cancelled = deleted on the provider side. */
  status: "confirmed" | "tentative" | "cancelled";
  /** transparent = "free" in the calendar: does not block the coach. */
  transparency: "opaque" | "transparent";
  /** Set on events PadelCoach created for a lesson. */
  lessonId: string | null;
}

export interface ListEventsResult {
  events: CalendarEvent[];
  nextSyncToken: string | null;
}

export interface UpsertEventInput {
  id?: string | null;
  lessonId: string;
  title: string;
  description?: string;
  location?: string;
  startsAt: string;
  endsAt: string;
}

export interface WatchResult {
  channelId: string;
  resourceId: string;
  expiresAt: number;
}

/** Thrown when an incremental sync token is no longer valid: do a full sync. */
export class SyncTokenExpiredError extends Error {
  constructor() {
    super("Calendar sync token expired");
  }
}

export interface CalendarProvider {
  readonly id: "google" | "fake";
  getAuthUrl(state: string, redirectUri: string): string;
  exchangeCode(code: string, redirectUri: string): Promise<CalendarTokens>;
  refresh(tokens: CalendarTokens): Promise<CalendarTokens>;
  listEvents(
    tokens: CalendarTokens,
    opts: { calendarId: string; syncToken?: string | null; timeMin?: string; timeMax?: string },
  ): Promise<ListEventsResult>;
  upsertEvent(tokens: CalendarTokens, calendarId: string, event: UpsertEventInput): Promise<{ id: string }>;
  deleteEvent(tokens: CalendarTokens, calendarId: string, eventId: string): Promise<void>;
  watch(
    tokens: CalendarTokens,
    calendarId: string,
    channel: { channelId: string; address: string; token: string },
  ): Promise<WatchResult>;
}
