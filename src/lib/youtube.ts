/**
 * Optional YouTube discovery + trending signals (backend-internal only).
 *
 * The YouTube Data API v3 is used the official way: presence-checked via an
 * env-supplied key (YOUTUBE_API_KEY), never logged, never shown in UI/messages.
 * YouTube results are used ONLY to derive candidate queries for the licensed
 * search engine and to generate trending signals in the backend. No media from
 * YouTube is ever fetched or downloaded.
 *
 * Guarantees:
 *  - Every public function is fail-safe: never throws, never crashes callers.
 *  - Fetch timeouts + size caps; malformed payloads degrade to [] / null.
 *  - When YOUTUBE_API_KEY is absent, the module is inert (empty results).
 */

import { cfg } from "@/lib/config";
import { fetchWithRetry } from "@/lib/http";

export interface YouTubeConfig {
  apiKey: string;
  region: string;
}

/** null when not configured → every call is a no-op. */
export function getYouTubeConfig(): YouTubeConfig | null {
  const c = cfg();
  if (!c.youtubeApiKey) return null;
  return { apiKey: c.youtubeApiKey, region: c.youtubeRegion };
}

export function isYouTubeEnabled(): boolean {
  return getYouTubeConfig() !== null;
}

export interface YTVideo {
  videoId: string;
  title: string;
  channelTitle: string;
}

const DEFAULT_TIMEOUT = 6_000;
const HARD_MAX_RESULTS = 10;

/**
 * Parse a YouTube API v3 `search` response (video items).
 * Best-effort, never throws.
 */
export function parseYouTubeSearchItems(json: unknown): YTVideo[] {
  if (!json || typeof json !== "object") return [];
  const items = (json as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  const out: YTVideo[] = [];
  for (const it of items.slice(0, HARD_MAX_RESULTS)) {
    const snippet = (it as { snippet?: { title?: unknown; channelTitle?: unknown } })?.snippet;
    const title = typeof snippet?.title === "string" ? snippet.title.trim() : "";
    const channel = typeof snippet?.channelTitle === "string" ? snippet.channelTitle.trim() : "";
    const id = (it as { id?: { videoId?: unknown } })?.id?.videoId;
    if (title && typeof id === "string" && id) out.push({ videoId: id.slice(0, 32), title: title.slice(0, 200), channelTitle: channel.slice(0, 120) });
  }
  return out;
}

async function fetchYouTubeSearch(params: URLSearchParams, timeoutMs: number, signal?: AbortSignal): Promise<YTVideo[]> {
  const config = getYouTubeConfig();
  if (!config) return [];
  const url = `https://www.googleapis.com/youtube/v3/search?${params.toString()}`;
  try {
    const res = await fetchWithRetry(url, {
      timeoutMs,
      retries: 1,
      signal,
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return [];
    // Never echo the URL (it contains the API key) in any error path.
    const json = await res.json().catch(() => null);
    return parseYouTubeSearchItems(json);
  } catch {
    return [];
  }
}

/** Search public YouTube videos by a free-form query. Never throws. */
export async function searchYouTube(query: string, opts: { maxResults?: number; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<YTVideo[]> {
  const config = getYouTubeConfig();
  const q = query.trim().slice(0, 200);
  if (!config || q.length < 2) return [];
  const max = Math.max(1, Math.min(HARD_MAX_RESULTS, opts.maxResults ?? 5));
  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    q,
    maxResults: String(max),
    regionCode: config.region,
    key: config.apiKey,
  });
  return fetchYouTubeSearch(params, opts.timeoutMs ?? DEFAULT_TIMEOUT, opts.signal);
}

/** Trending public videos (chart=mostPopular). Never throws. */
export async function trendingVideos(opts: { maxResults?: number; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<YTVideo[]> {
  const config = getYouTubeConfig();
  if (!config) return [];
  const max = Math.max(1, Math.min(HARD_MAX_RESULTS, opts.maxResults ?? 5));
  const params = new URLSearchParams({
    part: "snippet",
    chart: "mostPopular",
    regionCode: config.region,
    maxResults: String(max),
    key: config.apiKey,
  });
  return fetchYouTubeSearch(params, opts.timeoutMs ?? DEFAULT_TIMEOUT, opts.signal);
}

/** Strip common YouTube title boilerplate: "(Official Video)", "[Lyrics]", "(HQ)" … */
export function stripYouTubeBoilerplate(title: string): string {
  return title
    .replace(/[\(（\[]\s*(official|official video|official music video|official audio|lyrics?|audio|hq|hd|4k|video|mv|visualizer|clip)\b[^\)（\]\)]*[\)）\]]/gi, "")
    .replace(/\s*[\[\]].*?[\[\]]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—|:]+|[\s\-–—|:]+$/g, "")
    .trim();
}

/**
 * Derive licensed-search candidate queries from one YouTube video title.
 * Never throws; bounded (≤ max); never includes the zero-length source.
 */
export function deriveCandidates(videoTitle: string, opts: { max?: number } = {}): string[] {
  const clean = stripYouTubeBoilerplate(videoTitle);
  if (clean.length < 2) return [];
  const max = opts.max ?? 2;
  const parts = clean
    .split(/\s[-–—|:]\s+/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 2);
  const queries: string[] = [clean];
  // Alternate reading order ("song artist" instead of "artist song") — YouTube
  // titles are ambiguous; the licensed search handles whichever order matches.
  if (parts.length >= 2) {
    const first = parts[0];
    const last = parts[parts.length - 1];
    if (first.toLowerCase() !== last.toLowerCase()) queries.push(`${last} ${first}`);
  }
  return [...new Set(queries.map((q) => q.replace(/\s+/g, " ").trim()))]
    .filter((q) => q.length >= 2)
    .slice(0, max);
}
