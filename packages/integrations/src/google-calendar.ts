import {
  type CalendarEvent,
  type CalendarProvider,
  type CalendarTokens,
  type ListEventsResult,
  SyncTokenExpiredError,
  type UpsertEventInput,
  type WatchResult,
} from "./calendar.js";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/calendar/v3";
export const GOOGLE_CALENDAR_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.readonly",
];

type FetchLike = typeof fetch;

interface GoogleEvent {
  id: string;
  status?: string;
  summary?: string;
  transparency?: string;
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
  extendedProperties?: { private?: Record<string, string> };
}

export class GoogleCalendarProvider implements CalendarProvider {
  readonly id = "google" as const;

  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly fetchImpl: FetchLike = fetch,
    /** Time zone used to turn all-day events ("2027-01-05") into instants. */
    private readonly defaultTimezoneOffset = "+01:00",
  ) {}

  getAuthUrl(state: string, redirectUri: string): string {
    const q = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: GOOGLE_CALENDAR_SCOPES.join(" "),
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      state,
    });
    return `${AUTH_URL}?${q}`;
  }

  async exchangeCode(code: string, redirectUri: string): Promise<CalendarTokens> {
    return this.token({ grant_type: "authorization_code", code, redirect_uri: redirectUri }, null);
  }

  async refresh(tokens: CalendarTokens): Promise<CalendarTokens> {
    if (!tokens.refreshToken) throw new Error("No refresh token: the coach must reconnect Google");
    return this.token({ grant_type: "refresh_token", refresh_token: tokens.refreshToken }, tokens.refreshToken);
  }

  private async token(params: Record<string, string>, previousRefresh: string | null): Promise<CalendarTokens> {
    const res = await this.fetchImpl(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: this.clientId, client_secret: this.clientSecret, ...params }),
    });
    if (!res.ok) throw new Error(`Google token error ${res.status}: ${await res.text()}`);
    const body = (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number };
    return {
      accessToken: body.access_token,
      refreshToken: body.refresh_token ?? previousRefresh,
      expiresAt: Date.now() + body.expires_in * 1000,
    };
  }

  private async call<T>(tokens: CalendarTokens, path: string, init: RequestInit = {}): Promise<T> {
    const res = await this.fetchImpl(`${API}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${tokens.accessToken}`, "content-type": "application/json", ...init.headers },
    });
    if (res.status === 410) throw new SyncTokenExpiredError();
    if (!res.ok) throw new Error(`Google Calendar ${init.method ?? "GET"} ${path} → ${res.status}: ${await res.text()}`);
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  async listEvents(
    tokens: CalendarTokens,
    opts: { calendarId: string; syncToken?: string | null; timeMin?: string; timeMax?: string },
  ): Promise<ListEventsResult> {
    const events: CalendarEvent[] = [];
    let pageToken: string | undefined;
    let nextSyncToken: string | null = null;
    do {
      const q = new URLSearchParams({ singleEvents: "true", showDeleted: "true", maxResults: "2500" });
      if (opts.syncToken) q.set("syncToken", opts.syncToken);
      else {
        if (opts.timeMin) q.set("timeMin", opts.timeMin);
        if (opts.timeMax) q.set("timeMax", opts.timeMax);
      }
      if (pageToken) q.set("pageToken", pageToken);
      const page = await this.call<{ items?: GoogleEvent[]; nextPageToken?: string; nextSyncToken?: string }>(
        tokens,
        `/calendars/${encodeURIComponent(opts.calendarId)}/events?${q}`,
      );
      for (const item of page.items ?? []) {
        const e = this.toEvent(item);
        if (e) events.push(e);
      }
      pageToken = page.nextPageToken;
      nextSyncToken = page.nextSyncToken ?? nextSyncToken;
    } while (pageToken);
    return { events, nextSyncToken };
  }

  private toEvent(item: GoogleEvent): CalendarEvent | null {
    const allDay = Boolean(item.start?.date && !item.start?.dateTime);
    const startsAt = item.start?.dateTime ?? (item.start?.date ? `${item.start.date}T00:00:00${this.defaultTimezoneOffset}` : null);
    const endsAt = item.end?.dateTime ?? (item.end?.date ? `${item.end.date}T00:00:00${this.defaultTimezoneOffset}` : null);
    if (item.status !== "cancelled" && (!startsAt || !endsAt)) return null;
    return {
      id: item.id,
      title: item.summary ?? "",
      startsAt: startsAt ? new Date(startsAt).toISOString() : new Date(0).toISOString(),
      endsAt: endsAt ? new Date(endsAt).toISOString() : new Date(0).toISOString(),
      allDay,
      status: item.status === "cancelled" ? "cancelled" : item.status === "tentative" ? "tentative" : "confirmed",
      transparency: item.transparency === "transparent" ? "transparent" : "opaque",
      lessonId: item.extendedProperties?.private?.padelcoachLessonId ?? null,
    };
  }

  async upsertEvent(tokens: CalendarTokens, calendarId: string, event: UpsertEventInput): Promise<{ id: string }> {
    const body = JSON.stringify({
      summary: event.title,
      description: event.description ?? "",
      location: event.location ?? "",
      start: { dateTime: event.startsAt },
      end: { dateTime: event.endsAt },
      extendedProperties: { private: { padelcoachLessonId: event.lessonId } },
    });
    const base = `/calendars/${encodeURIComponent(calendarId)}/events`;
    const res = event.id
      ? await this.call<{ id: string }>(tokens, `${base}/${encodeURIComponent(event.id)}`, { method: "PATCH", body })
      : await this.call<{ id: string }>(tokens, base, { method: "POST", body });
    return { id: res.id };
  }

  async deleteEvent(tokens: CalendarTokens, calendarId: string, eventId: string): Promise<void> {
    await this.call(tokens, `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`, {
      method: "DELETE",
    });
  }

  async watch(
    tokens: CalendarTokens,
    calendarId: string,
    channel: { channelId: string; address: string; token: string },
  ): Promise<WatchResult> {
    const res = await this.call<{ id: string; resourceId: string; expiration: string }>(
      tokens,
      `/calendars/${encodeURIComponent(calendarId)}/events/watch`,
      {
        method: "POST",
        body: JSON.stringify({ id: channel.channelId, type: "web_hook", address: channel.address, token: channel.token }),
      },
    );
    return { channelId: res.id, resourceId: res.resourceId, expiresAt: Number(res.expiration) };
  }
}
