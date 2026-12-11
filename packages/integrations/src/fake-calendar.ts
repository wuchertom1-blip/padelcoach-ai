import type {
  CalendarEvent,
  CalendarProvider,
  CalendarTokens,
  ListEventsResult,
  UpsertEventInput,
  WatchResult,
} from "./calendar.js";

/**
 * In-memory calendar for local development and tests ("bac à sable").
 * Behaves like Google for sync tokens: a token returns only what changed since it was issued.
 */
export class FakeCalendarProvider implements CalendarProvider {
  readonly id = "fake" as const;
  private events = new Map<string, CalendarEvent & { version: number }>();
  private version = 0;
  private seq = 0;
  readonly watches: { calendarId: string; channelId: string; address: string; token: string }[] = [];

  getAuthUrl(state: string, redirectUri: string): string {
    const q = new URLSearchParams({ code: "fake-code", state });
    return `${redirectUri}?${q}`;
  }

  async exchangeCode(code: string): Promise<CalendarTokens> {
    if (code !== "fake-code") throw new Error("Invalid code");
    return { accessToken: "fake-access", refreshToken: "fake-refresh", expiresAt: Date.now() + 3_600_000 };
  }

  async refresh(tokens: CalendarTokens): Promise<CalendarTokens> {
    return { ...tokens, accessToken: "fake-access", expiresAt: Date.now() + 3_600_000 };
  }

  /** Test helper: the coach adds a personal event in their calendar. */
  addPersonalEvent(e: { title: string; startsAt: string; endsAt: string; transparency?: "opaque" | "transparent" }): string {
    const id = `fake-${++this.seq}`;
    this.events.set(id, {
      id,
      title: e.title,
      startsAt: new Date(e.startsAt).toISOString(),
      endsAt: new Date(e.endsAt).toISOString(),
      allDay: false,
      status: "confirmed",
      transparency: e.transparency ?? "opaque",
      lessonId: null,
      version: ++this.version,
    });
    return id;
  }

  /** Test helper: the coach deletes an event in their calendar. */
  removeEvent(id: string): void {
    const e = this.events.get(id);
    if (e) this.events.set(id, { ...e, status: "cancelled", version: ++this.version });
  }

  all(): CalendarEvent[] {
    return [...this.events.values()].filter((e) => e.status !== "cancelled");
  }

  async listEvents(
    _tokens: CalendarTokens,
    opts: { calendarId: string; syncToken?: string | null; timeMin?: string; timeMax?: string },
  ): Promise<ListEventsResult> {
    const since = opts.syncToken ? Number(opts.syncToken) : 0;
    const min = opts.timeMin ? Date.parse(opts.timeMin) : -Infinity;
    const max = opts.timeMax ? Date.parse(opts.timeMax) : Infinity;
    const events = [...this.events.values()]
      .filter((e) => e.version > since)
      .filter((e) => opts.syncToken || (Date.parse(e.endsAt) > min && Date.parse(e.startsAt) < max))
      .map(({ version: _v, ...e }) => e);
    return { events, nextSyncToken: String(this.version) };
  }

  async upsertEvent(_tokens: CalendarTokens, _calendarId: string, event: UpsertEventInput): Promise<{ id: string }> {
    const id = event.id ?? `fake-${++this.seq}`;
    this.events.set(id, {
      id,
      title: event.title,
      startsAt: new Date(event.startsAt).toISOString(),
      endsAt: new Date(event.endsAt).toISOString(),
      allDay: false,
      status: "confirmed",
      transparency: "opaque",
      lessonId: event.lessonId,
      version: ++this.version,
    });
    return { id };
  }

  async deleteEvent(_tokens: CalendarTokens, _calendarId: string, eventId: string): Promise<void> {
    this.removeEvent(eventId);
  }

  async watch(
    _tokens: CalendarTokens,
    calendarId: string,
    channel: { channelId: string; address: string; token: string },
  ): Promise<WatchResult> {
    this.watches.push({ calendarId, ...channel });
    return { channelId: channel.channelId, resourceId: `res-${channel.channelId}`, expiresAt: Date.now() + 7 * 86_400_000 };
  }
}
