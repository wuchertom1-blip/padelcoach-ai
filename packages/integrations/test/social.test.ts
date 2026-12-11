import { describe, expect, it } from "vitest";
import { InstagramGraphProvider, playtomicLink } from "../src/index.js";

function mockFetch(responses: Record<string, unknown>) {
  const calls: { url: string; body: string | null }[] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), body: init?.body ? String(init.body) : null });
    const key = Object.keys(responses).find((k) => String(url).includes(k));
    return new Response(JSON.stringify(key ? responses[key] : {}), { status: key ? 200 : 404 });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe("InstagramGraphProvider", () => {
  it("keeps only pages with an Instagram professional account", async () => {
    const { fn } = mockFetch({
      "oauth/access_token": { access_token: "tok" },
      "me/accounts": { data: [{ name: "Sans IG", access_token: "p1" }, { name: "Coach Max", access_token: "p2", instagram_business_account: { id: "1784", username: "max.padel" } }] },
    });
    const p = new InstagramGraphProvider("app", "secret", "v26.0", fn);
    expect(await p.connect("code", "https://api.example/cb")).toEqual([{ igUserId: "1784", username: "max.padel", pageName: "Coach Max", accessToken: "p2" }]);
    expect(p.authUrl("st", "https://api.example/cb")).toContain("instagram_content_publish");
  });

  it("publishes a story: container with media_type STORIES, waits for FINISHED, then media_publish", async () => {
    const { fn, calls } = mockFetch({ "1784/media_publish": { id: "999" }, "1784/media": { id: "c1" }, "c1?": { status_code: "FINISHED" } });
    const p = new InstagramGraphProvider("app", "secret", "v26.0", fn, async () => {});
    expect(await p.publish({ igUserId: "1784", accessToken: "t", imageUrl: "https://x/i.png", kind: "story" })).toEqual({ id: "999" });
    expect(calls[0]!.body).toContain("media_type=STORIES");
    expect(calls[2]!.body).toContain("creation_id=c1");
  });
});

describe("playtomicLink", () => {
  it("uses the club page when it is a Playtomic URL, a search otherwise", () => {
    expect(playtomicLink({ name: "Club", playtomicUrl: "https://playtomic.io/club/1" })).toBe("https://playtomic.io/club/1");
    expect(playtomicLink({ name: "Urban Padel", playtomicUrl: "https://evil.example" })).toBe("https://playtomic.io/search?q=Urban%20Padel");
  });
});
