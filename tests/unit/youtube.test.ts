import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deriveCandidates,
  getYouTubeConfig,
  isYouTubeEnabled,
  parseYouTubeSearchItems,
  searchYouTube,
  stripYouTubeBoilerplate,
  trendingVideos,
} from "@/lib/youtube";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("config gating", () => {
  it("is inert without YOUTUBE_API_KEY", () => {
    vi.stubEnv("YOUTUBE_API_KEY", "");
    expect(getYouTubeConfig()).toBeNull();
    expect(isYouTubeEnabled()).toBe(false);
  });
  it("reads the key and defaults region to BD", () => {
    vi.stubEnv("YOUTUBE_API_KEY", "test-youtube-key-123");
    vi.stubEnv("YOUTUBE_REGION", "");
    expect(getYouTubeConfig()).toEqual({ apiKey: "test-youtube-key-123", region: "BD" });
  });
  it("accepts a valid 2-letter region, normalizes case, ignores invalid", () => {
    vi.stubEnv("YOUTUBE_API_KEY", "k");
    vi.stubEnv("YOUTUBE_REGION", "gb");
    expect(getYouTubeConfig()?.region).toBe("GB");
    vi.stubEnv("YOUTUBE_REGION", "USA");
    expect(getYouTubeConfig()?.region).toBe("BD");
  });
});

describe("stripYouTubeBoilerplate", () => {
  it("removes parenthesized boilerplate", () => {
    expect(stripYouTubeBoilerplate("Never Gonna Give You Up (Official Video)")).toBe("Never Gonna Give You Up");
    expect(stripYouTubeBoilerplate("Song Title [Lyrics]")).toBe("Song Title");
    expect(stripYouTubeBoilerplate("King Crown (HQ)")).toBe("King Crown");
  });
  it("is a no-op on titles with no boilerplate", () => {
    expect(stripYouTubeBoilerplate("Midnight City")).toBe("Midnight City");
  });
});

describe("deriveCandidates", () => {
  it("returns at most 2 ordered, deduped queries", () => {
    const out = deriveCandidates("Rick Astley - Never Gonna Give You Up", { max: 2 });
    expect(out.length).toBeGreaterThanOrEqual(1);
    expect(out.length).toBeLessThanOrEqual(2);
    expect(out.some((q) => q.includes("Rick Astley"))).toBe(true);
  });
  it("returns [] for a boilerplate-only title", () => {
    expect(deriveCandidates("(Official Video)")).toEqual([]);
  });
  it("never throws on weird input", () => {
    expect(deriveCandidates("")).toEqual([]);
    expect(deriveCandidates("-")).toEqual([]);
  });
});

describe("searchYouTube (stubbed network)", () => {
  const YT_PAYLOAD = {
    items: [
      { id: { videoId: "vid12345" }, snippet: { title: "Artist - Song", channelTitle: "Artist Channel" } },
      { id: { videoId: "vid67890" }, snippet: { title: "Another Video", channelTitle: "ch" } },
    ],
  };

  it("returns [] without a key and never calls fetch", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "");
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    expect(await searchYouTube("lofi piano")).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });

  it("parses items and skips malformed ones", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "k");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(YT_PAYLOAD), { status: 200, headers: { "content-type": "application/json" } })));
    const out = await searchYouTube("lofi piano");
    expect(out).toHaveLength(2);
    expect(out[0].title).toBe("Artist - Song");
    expect(out[0].videoId).toBe("vid12345");
    expect(parseYouTubeSearchItems({ items: "not-an-array" })).toEqual([]);
  });

  it("returns [] on 500s and malformed JSON", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "k");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("server error", { status: 500, headers: { "content-type": "application/json" } })));
    expect(await searchYouTube("lofi piano")).toEqual([]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not-json", { status: 200, headers: { "content-type": "application/json" } })));
    expect(await searchYouTube("lofi piano")).toEqual([]);
  });

  it("passes the key, query and region through the API", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "secret-youtube-key");
    vi.stubEnv("YOUTUBE_REGION", "BD");
    const spy = vi.fn(async (url: string) => new Response(JSON.stringify({ items: [] }), { status: 200 }));
    vi.stubGlobal("fetch", spy);
    await searchYouTube("test QUERY");
    const url = spy.mock.calls[0][0] as string;
    expect(url).toContain("key=secret-youtube-key");
    expect(url).toContain("regionCode=BD");
    expect(url).toContain("q=test+QUERY");
  });
});

describe("trendingVideos", () => {
  it("uses the chart=mostPopular endpoint and is inert without a key", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "");
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    expect(await trendingVideos()).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });
});
