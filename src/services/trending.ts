/**
 * Trending search signals — backend-only, process-local, bounded.
 *
 * User-typed queries (and derived YouTube-signal queries) are recorded here and
 * merged into a small trending list. Nothing is shown to users; this is internal
 * discovery/signal plumbing only. The default candidate source is internal search
 * frequency; when a YouTube API key is configured the trending list is augmented
 * with YouTube trending-video titles (best-effort, never throws).
 *
 * Bounded: at most MAX_ENTRIES keys kept in memory; beyond that the least-recent
 * entry is evicted. Honest limitation: signals are per-process — multi-instance
 * deployments do not share trending (they share the DB, not this map).
 */

import { deriveCandidates, searchYouTube, trendingVideos, type YTVideo } from "@/lib/youtube";

const MAX_ENTRIES = 200;

interface TrendingEntry {
  count: number;
  lastSeenAt: number;
}

const counts = new Map<string, TrendingEntry>();

function normalize(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 100);
}

/** Record a user-typed search query (never throws). */
export function recordSearch(query: string, now: number = Date.now()): void {
  try {
    const q = normalize(query);
    if (q.length < 2) return;
    const e = counts.get(q);
    if (e) {
      e.count = Math.min(e.count + 1, 10_000);
      e.lastSeenAt = now;
    } else {
      counts.set(q, { count: 1, lastSeenAt: now });
    }
    if (counts.size > MAX_ENTRIES) {
      // Evict the oldest-lastSeen entry.
      let oldestKey: string | null = null;
      let oldestSeen = Infinity;
      for (const [k, v] of counts) {
        if (v.lastSeenAt < oldestSeen) {
          oldestSeen = v.lastSeenAt;
          oldestKey = k;
        }
      }
      if (oldestKey) counts.delete(oldestKey);
    }
  } catch {
    /* never crash a caller */
  }
}

function score(entry: TrendingEntry, now: number): number {
  const ageMin = Math.max(1, (now - entry.lastSeenAt) / 60_000);
  return entry.count * (60 / ageMin);
}

/** Top internal queries by recency-weighted frequency (never throws). */
export function getTrendingSearches(limit = 10, now: number = Date.now()): { query: string; count: number; lastSeenAt: number }[] {
  try {
    return [...counts.entries()]
      .map(([query, e]) => ({ query, count: e.count, lastSeenAt: e.lastSeenAt, score: score(e, now) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.max(1, limit))
      .map(({ query, count, lastSeenAt }) => ({ query, count, lastSeenAt }));
  } catch {
    return [];
  }
}

export interface TrendingSignal {
  query: string;
  source: "internal" | "youtube";
  count: number;
}

function tiles(signals: TrendingSignal[], max: number): TrendingSignal[] {
  return [...signals].sort((a, b) => b.count - a.count).slice(0, max);
}

/**
 * YouTube-derived trending queries from a list of trending videos (best-effort).
 */
async function youtubeTrendingSignals(videos: YTVideo[], max: number): Promise<TrendingSignal[]> {
  const out: TrendingSignal[] = [];
  for (const v of videos) {
    for (const q of deriveCandidates(v.title, { max: 1 })) {
      if (q) out.push({ query: q, source: "youtube", count: 1 });
    }
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Merged trending signals: internal search frequency + (optional) YouTube trending.
 * YouTube plumbing stays server-side and best-effort; internal search frequency wins ties.
 */
export async function getTrendingSignals(limit = 10, opts: { signal?: AbortSignal } = {}): Promise<TrendingSignal[]> {
  const internal = getTrendingSearches(limit, Date.now()).map<TrendingSignal>((t) => ({ query: t.query, source: "internal", count: t.count }));
  let external: TrendingSignal[] = [];
  try {
    external = await youtubeTrendingSignals(await trendingVideos({ signal: opts.signal, maxResults: 5 }), limit);
  } catch {
    external = [];
  }
  // Internal signals always win; merge youtube queries only when not already covered.
  const internalKeys = new Set(internal.map((s) => s.query));
  const merged = [...internal];
  for (const s of external) {
    if (merged.length >= limit) break;
    if (internalKeys.has(s.query)) continue;
    merged.push(s);
  }
  return tiles(merged, limit);
}

/** YouTube-derived candidate queries for the search engine (bounded, never throws). */
export async function youtubeCandidateQueries(query: string, opts: { max?: number; signal?: AbortSignal; timeoutMs?: number } = {}): Promise<string[]> {
  try {
    const videos = await searchYouTube(query, { maxResults: 5, timeoutMs: opts.timeoutMs, signal: opts.signal });
    if (!videos.length) return [];
    const derived = videos.flatMap((v) => deriveCandidates(v.title, { max: 1 }));
    const out: string[] = [];
    for (const q of derived) {
      const n = normalize(q);
      if (n.length >= 2 && n !== normalize(query) && !out.includes(n)) out.push(n);
      if (out.length >= (opts.max ?? 2)) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** Test helper: wipe all tracked queries. */
export function _resetTrendingForTests(): void {
  counts.clear();
}
