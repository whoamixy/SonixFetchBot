import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  _resetTrendingForTests,
  getTrendingSignals,
  getTrendingSearches,
  recordSearch,
  youtubeCandidateQueries,
} from "@/services/trending";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

beforeEach(() => _resetTrendingForTests());

describe("recordSearch / getTrendingSearches", () => {
  it("counts queries and orders by recency-weighted frequency", () => {
    const now = Date.now();
    recordSearch("lofi piano", now);
    recordSearch("lofi piano", now);
    recordSearch("lofi piano", now);
    recordSearch("jazz piano", now);
    const out = getTrendingSearches(5, now);
    expect(out[0].query).toBe("lofi piano");
    expect(out[0].count).toBe(3);
    expect(out[1].query).toBe("jazz piano");
  });

  it("normalizes whitespace/case and ignores short queries", () => {
    recordSearch("   LOFI   PIANO  ");
    recordSearch("a");
    const out = getTrendingSearches(5);
    expect(out.map((t) => t.query)).toContain("lofi piano");
    expect(out.map((t) => t.query)).not.toContain("a");
  });

  it("is bounded at MAX_ENTRIES", () => {
    for (let i = 0; i < 250; i++) recordSearch(`query-${i}`);
    expect(getTrendingSearches(300).length).toBeLessThanOrEqual(200);
  });

  it("never throws", () => {
    expect(() => recordSearch("")).not.toThrow();
    expect(() => recordSearch("   ")).not.toThrow();
  });
});

describe("getTrendingSignals", () => {
  it("is internal-only when YouTube is not configured", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "");
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    recordSearch("lofi piano");
    const out = await getTrendingSignals(5);
    expect(out[0].source).toBe("internal");
    expect(out[0].query).toBe("lofi piano");
    expect(spy).not.toHaveBeenCalled();
  });

  it("merges YouTube-derived queries, internal wins ties", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "k");
    recordSearch("lofi piano");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      items: [{ id: { videoId: "v1" }, snippet: { title: "Trending Song (Official Video)", channelTitle: "Artist" } }],
    }), { status: 200 })));
    const out = await getTrendingSignals(5);
    const internal = out.filter((s) => s.source === "internal");
    const yt = out.filter((s) => s.source === "youtube");
    expect(internal.map((s) => s.query)).toContain("lofi piano");
    expect(yt.length).toBeGreaterThanOrEqual(1);
    expect(yt[0].query).not.toBe("lofi piano");
  });
});

describe("youtubeCandidateQueries", () => {
  it("is inert without a key", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "");
    expect(await youtubeCandidateQueries("lofi piano")).toEqual([]);
  });

  it("derives bounded, deduped queries and skips YouTube-failure", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "k");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      items: [
        { id: { videoId: "v1" }, snippet: { title: "Nice Song - Good Artist (Official Video)", channelTitle: "c" } },
        { id: { videoId: "v2" }, snippet: { title: "Nice Song - Good Artist (Official Video)", channelTitle: "c" } },
      ],
    }), { status: 200 })));
    const out = await youtubeCandidateQueries("lofi piano", { max: 2 });
    expect(out.length).toBeGreaterThanOrEqual(1);
    expect(out.length).toBeLessThanOrEqual(2);
    expect(new Set(out).size).toBe(out.length);
  });
});
