import type { Track } from "@/db/schema";
import { log } from "@/lib/log";
import { scoreTrack } from "@/lib/relevance";
import { archiveEnabled, enabledAdapters, recordProviderResult } from "@/providers/registry";
import type { ProviderTrack } from "@/providers/types";
import { searchArchive, upsertProviderTrack } from "./tracks";

const cache = new Map<string, { at: number; ids: number[] }>();
const CACHE_TTL = 60_000;

export function normalizeQuery(q: string): string {
  return q.replace(/\s+/g, " ").trim().slice(0, 100);
}

const dedupeKey = (t: { title: string; artist: string }) => `${t.title}|${t.artist}`.toLowerCase().replace(/[^\p{L}\p{N}|]/gu, "");

/** Interleave lists round-robin so every provider is represented near the top. */
export function interleave<T>(lists: T[][]): T[] {
  const out: T[] = [];
  const max = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < max; i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

/**
 * Searches the archive and all enabled providers in parallel. A failing provider degrades gracefully:
 * it is recorded (admin dashboard) and the others still answer.
 */
export async function searchTracks(rawQuery: string, opts: { limit?: number; timeoutMs?: number } = {}): Promise<{ tracks: Track[]; errors: string[] }> {
  const query = normalizeQuery(rawQuery);
  const limit = opts.limit ?? 15;
  if (query.length < 2) return { tracks: [], errors: [] };

  const key = `${query.toLowerCase()}|${limit}`;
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
        // Admin-configurable per-provider overrides (see Providers tab).
        const pLimit = Number(config.limit) > 0 ? Math.min(30, Number(config.limit)) : Math.ceil(limit / 2);
        const pTimeout = Number(config.timeoutMs) > 0 ? Math.min(20000, Number(config.timeoutMs)) : timeoutMs;
        const res = await adapter.search(query, { limit: pLimit, timeoutMs: pTimeout });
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

  const archived = (await archiveEnabled()) ? await searchArchive(query, 5) : [];
  const seen = new Set(archived.map(dedupeKey));
  const merged: ProviderTrack[] = [];
  for (const p of interleave(providerLists)) {
    const k = dedupeKey(p);
    if (seen.has(k)) continue;
    seen.add(k);
    merged.push(p);
  }

  // Language-aware relevance ranking across archive + provider candidates.
  // Archive items are already DB rows; provider candidates are not yet upserted.
  const ranked = [
    ...archived.map((t) => ({ kind: "archive" as const, t, score: scoreTrack(query, { title: t.title, artist: t.artist, album: t.album, downloadable: t.downloadable, archived: true, downloadCount: t.downloadCount }) })),
    ...merged.map((p) => ({ kind: "provider" as const, t: p, score: scoreTrack(query, { title: p.title, artist: p.artist, album: p.album, downloadable: p.downloadable }) })),
  ].sort((a, b) => b.score - a.score);

  // Upsert candidates in parallel — sequential provider upserts would add a
  // roundtrip per track to every single search.
  const rows: Track[] = await Promise.all(
    ranked.slice(0, limit).map(async ({ kind, t }) => (kind === "archive" ? (t as Track) : await upsertProviderTrack(t as ProviderTrack))),
  );

  cache.set(key, { at: Date.now(), ids: rows.map((r) => r.id) });
  if (cache.size > 300) cache.delete(cache.keys().next().value as string);
  return { tracks: rows, errors };
}

export function clearSearchCache() {
  cache.clear();
}
