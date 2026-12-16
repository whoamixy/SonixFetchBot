import type { Track } from "@/db/schema";
import { cleanMatchText } from "@/lib/link-bypass";
import { log } from "@/lib/log";
import { scoreTrack } from "@/lib/relevance";
import { archiveEnabled, enabledAdapters, recordProviderResult } from "@/providers/registry";
import type { ProviderTrack } from "@/providers/types";
import { recordSearch, youtubeCandidateQueries } from "@/services/trending";
import { searchArchive, upsertProviderTrack } from "./tracks";

const cache = new Map<string, { at: number; ids: number[] }>();
const CACHE_TTL = 60_000;

export function normalizeQuery(q: string): string {
  return q.replace(/\s+/g, " ").trim().slice(0, 100);
}

const dedupeKey = (t: { title: string; artist: string }) =>
  `${cleanMatchText(t.title, 100)}|${cleanMatchText(t.artist, 100)}`.toLowerCase().replace(/[^\p{L}\p{N}|]/gu, "");

export function interleave<T>(lists: T[][]): T[] {
  const out: T[] = [];
  const max = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < max; i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

export async function searchTracks(
  rawQuery: string,
  opts: { limit?: number; timeoutMs?: number; signal?: AbortSignal; internal?: boolean } = {},
): Promise<{ tracks: Track[]; errors: string[] }> {
  const query = normalizeQuery(rawQuery);
  const providerQuery = cleanMatchText(query, 100) || query;
  const limit = opts.limit ?? 15;
  if (query.length < 2) return { tracks: [], errors: [] };

  if (!opts.internal) recordSearch(query);

  const key = `${query.toLowerCase()}|${limit}|${opts.internal ? "i" : "u"}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL) {
    const { inArray } = await import("drizzle-orm");
    const { db } = await import("@/db");
    const { tracks: t } = await import("@/db/schema");
    const rows = hit.ids.length ? await db.select().from(t).where(inArray(t.id, hit.ids)) : [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    return { tracks: hit.ids.map((id) => byId.get(id)).filter(Boolean) as Track[], errors: [] };
  }

  const errors: string[] = [];
  const adapters = await enabledAdapters();
  const timeoutMs = opts.timeoutMs ?? 8000;

  const providerLists = await Promise.all(
    adapters.map(async ({ adapter, config }): Promise<ProviderTrack[]> => {
      const t0 = Date.now();
      try {
        const pLimit = Number(config.limit) > 0 ? Math.min(30, Number(config.limit)) : Math.ceil(limit / 2);
        const pTimeout = Number(config.timeoutMs) > 0 ? Math.min(20000, Number(config.timeoutMs)) : timeoutMs;
        const res = await adapter.search(providerQuery, { limit: pLimit, timeoutMs: pTimeout, signal: opts.signal });
        await recordProviderResult(adapter.key, true, Date.now() - t0);
        return res;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        errors.push(adapter.key);
        await recordProviderResult(adapter.key, false, Date.now() - t0, msg);
        log("warn", "provider", `Search failed: ${adapter.key}`, { error: msg, query });
        return [];
      }
    }),
  );

  const archived = (await archiveEnabled()) ? await searchArchive(providerQuery, 5) : [];
  const seen = new Set(archived.map(dedupeKey));
  const merged: ProviderTrack[] = [];
  for (const p of interleave(providerLists)) {
    const k = dedupeKey(p);
    if (seen.has(k)) continue;
    seen.add(k);
    merged.push(p);
  }

  const ranked = [
    ...archived.map((t) => ({
      kind: "archive" as const,
      t,
      score: scoreTrack(providerQuery, {
        title: t.title,
        artist: t.artist,
        album: t.album,
        downloadable: t.downloadable,
        archived: true,
        downloadCount: t.downloadCount,
      }),
    })),
    ...merged.map((p) => ({
      kind: "provider" as const,
      t: p,
      score: scoreTrack(providerQuery, {
        title: p.title,
        artist: p.artist,
        album: p.album,
        downloadable: p.downloadable,
      }),
    })),
  ].sort((a, b) => b.score - a.score);

  const rows: Track[] = await Promise.all(
    ranked.slice(0, limit).map(async ({ kind, t }) => (kind === "archive" ? (t as Track) : await upsertProviderTrack(t as ProviderTrack))),
  );

  if (!opts.internal && rows.length < 3) {
    const extra = await fetchYouTubeDerivedTracks(providerQuery, rows, opts);
    if (extra.length) {
      const seenIds = new Set(rows.map((r) => r.id));
      for (const t of extra) {
        if (seenIds.has(t.id)) continue;
        seenIds.add(t.id);
        rows.push(t);
      }
    }
  }

  cache.set(key, { at: Date.now(), ids: rows.map((r) => r.id) });
  if (cache.size > 300) cache.delete(cache.keys().next().value as string);
  return { tracks: rows, errors };
}

async function fetchYouTubeDerivedTracks(
  query: string,
  primary: Track[],
  opts: { limit?: number; timeoutMs?: number; signal?: AbortSignal },
): Promise<Track[]> {
  try {
    const deadline = AbortSignal.timeout(3500);
    const signal = opts.signal ? AbortSignal.any([opts.signal, deadline]) : deadline;
    const derived = await youtubeCandidateQueries(query, { max: 2, timeoutMs: 3000, signal });
    if (!derived.length) return [];
    const existing = new Set(primary.map((t) => t.id));
    const settled = await Promise.allSettled(derived.map((d) => searchTracks(d, { limit: 5, internal: true, timeoutMs: 3000, signal })));
    const out: Track[] = [];
    const seenIds = new Set(existing);
    const seenKeys = new Set(primary.map((t) => dedupeKey(t)));
    for (const r of settled) {
      if (r.status !== "fulfilled") continue;
      for (const t of r.value.tracks) {
        if (seenIds.has(t.id)) continue;
        const k = dedupeKey(t);
        if (seenKeys.has(k)) continue;
        seenIds.add(t.id);
        seenKeys.add(k);
        out.push(t);
        if (out.length >= Math.max(0, (opts.limit ?? 15) - existing.size)) return out;
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function clearSearchCache() {
  cache.clear();
}
