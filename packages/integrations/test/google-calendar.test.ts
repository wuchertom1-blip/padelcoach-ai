import { describe, expect, it } from "vitest";
import { GoogleCalendarProvider, SyncTokenExpiredError } from "../src/index.js";

const tokens = { accessToken: "at", refreshToken: "rt", expiresAt: Date.now() + 60_000 };

function mockFetch(responses: { status?: number; body?: unknown }[]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const r = responses.shift() ?? { status: 200, body: {} };
    return new Response(r.status === 204 ? null : JSON.stringify(r.body ?? {}), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe("GoogleCalendarProvider", () => {
  it("builds an offline consent URL", () => {
    const g = new GoogleCalendarProvider("cid", "secret");
    const url = new URL(g.getAuthUrl("st", "https://api.example.com/cb"));
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("state")).toBe("st");
    expect(url.searchParams.get("scope")).toContain("calendar.events");
  });

  it("follows pages and maps events, including all-day and lesson events", async () => {
    const { fn, calls } = mockFetch([
      {
        body: {
          items: [{ id: "1", summary: "Dentiste", start: { dateTime: "2027-01-05T10:00:00+01:00" }, end: { dateTime: "2027-01-05T11:00:00+01:00" } }],
          nextPageToken: "p2",
        },
      },
      {
        body: {
          items: [
            { id: "2", summary: "Vacances", start: { date: "2027-01-06" }, end: { date: "2027-01-07" }, transparency: "transparent" },
            { id: "3", status: "cancelled" },
            {
              id: "4",
              summary: "Cours",
              start: { dateTime: "2027-01-05T18:00:00+01:00" },
              end: { dateTime: "2027-01-05T19:00:00+01:00" },
              extendedProperties: { private: { padelcoachLessonId: "lesson-1" } },
            },
          ],
          nextSyncToken: "sync-1",
        },
      },
    ]);
    const g = new GoogleCalendarProvider("cid", "secret", fn);
    const r = await g.listEvents(tokens, { calendarId: "primary", timeMin: "2027-01-01T00:00:00Z" });
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url).toContain("pageToken=p2");
    expect(r.nextSyncToken).toBe("sync-1");
    expect(r.events.map((e) => [e.id, e.status, e.allDay, e.transparency, e.lessonId])).toEqual([
      ["1", "confirmed", false, "opaque", null],
      ["2", "confirmed", true, "transparent", null],
      ["3", "cancelled", false, "opaque", null],
      ["4", "confirmed", false, "opaque", "lesson-1"],
    ]);
    expect(r.events[0]!.startsAt).toBe("2027-01-05T09:00:00.000Z");
  });

  it("signals an expired sync token (HTTP 410)", async () => {
    const { fn } = mockFetch([{ status: 410, body: {} }]);
    const g = new GoogleCalendarProvider("cid", "secret", fn);
    await expect(g.listEvents(tokens, { calendarId: "primary", syncToken: "old" })).rejects.toBeInstanceOf(SyncTokenExpiredError);
  });

  it("patches an existing event and tags it with the lesson id", async () => {
    const { fn, calls } = mockFetch([{ body: { id: "evt" } }]);
    const g = new GoogleCalendarProvider("cid", "secret", fn);
    await g.upsertEvent(tokens, "primary", {
      id: "evt",
      lessonId: "L1",
      title: "Cours",
      startsAt: "2027-01-05T17:00:00Z",
      endsAt: "2027-01-05T18:00:00Z",
    });
    expect(calls[0]!.init?.method).toBe("PATCH");
    expect(JSON.parse(String(calls[0]!.init?.body)).extendedProperties.private.padelcoachLessonId).toBe("L1");
  });

  it("keeps the refresh token when Google does not return a new one", async () => {
    const { fn } = mockFetch([{ body: { access_token: "new", expires_in: 3600 } }]);
    const g = new GoogleCalendarProvider("cid", "secret", fn);
    const t = await g.refresh(tokens);
    expect(t).toMatchObject({ accessToken: "new", refreshToken: "rt" });
  });
});
