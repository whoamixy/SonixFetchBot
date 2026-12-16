import { asc, desc, ilike, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { tracks, type Track } from "@/db/schema";
import { log } from "@/lib/log";
import { rankByRelevance } from "@/lib/relevance";
import { getSetting } from "@/lib/settings";
import { recordSearch, youtubeCandidateQueries } from "@/services/trending";
import { searchAudius } from "./providers/audius";
import { searchInternetArchive } from "./providers/internetarchive";
import { searchJamendo } from "./providers/jamendo";
import { upsertProviderTrack, type ProviderTrack } from "./tracks";

export interface SearchResult {
  tracks: Track[];
  errors: string[];
}

function uniqueQueries(primary: string, extra: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of [primary, ...extra]) {
    const q = raw.replace(/\s+/g, " ").trim();
    const key = q.toLowerCase();
    if (q.length >= 2 && !seen.has(key)) {
      seen.add(key);
      out.push(q);
    }
  }
  return out.slice(0, 3);
}

async function queryDbCandidates(query: string, limit: number): Promise<Track[]> {
  const clean = query.trim().slice(0, 120);
  if (!clean) return [];
  const pattern = `%${clean.replace(/[%_]/g, "\\$&")}%`;
  try {
    const rows = await db
      .select()
      .from(tracks)
      .where(
        or(
          ilike(tracks.title, pattern),
          ilike(tracks.artist, pattern),
          ilike(tracks.album, pattern),
        ),
      )
      .orderBy(desc(tracks.downloadCount), asc(tracks.id))
      .limit(Math.max(10, limit * 2));
    return rows.filter((t) => !t.hidden);
  } catch (e) {
    log("warn", "provider", "DB candidate lookup failed", { error: e instanceof Error ? e.message : String(e) });
    return [];
  }
}

async function runProviderBatch(
  queries: string[],
  perProviderLimit: number,
  signal?: AbortSignal,
): Promise<{ items: ProviderTrack[]; errors: string[] }> {
  const errors: string[] = [];
  const collected: ProviderTrack[] = [];

  const providers: { name: string; fn: (q: string) => Promise<ProviderTrack[]> }[] = [
    { name: "jamendo", fn: (q) => searchJamendo(q, { limit: perProviderLimit, signal }) },
    { name: "audius", fn: (q) => searchAudius(q, { limit: perProviderLimit, signal }) },
    { name: "internetarchive", fn: (q) => searchInternetArchive(q, { limit: perProviderLimit, signal }) },
  ];

  const tasks: Promise<void>[] = [];
  for (const q of queries) {
    for (const p of providers) {
      tasks.push(
        p
          .fn(q)
          .then((list) => {
            if (Array.isArray(list) && list.length) collected.push(...list);
          })
          .catch((e) => {
            const msg = e instanceof Error ? e.message : String(e);
            if (!errors.includes(`${p.name}: ${msg}`)) errors.push(`${p.name}: ${msg}`);
          }),
      );
    }
  }

  await Promise.allSettled(tasks);
  return { items: collected, errors };
}

export async function searchTracks(
  rawQuery: string,
  opts: { limit?: number; signal?: AbortSignal } = {},
): Promise<SearchResult> {
  const query = rawQuery.replace(/\s+/g, " ").trim().slice(0, 200);
  const limit = Math.max(1, Math.min(50, opts.limit ?? 15));
  if (query.length < 2) return { tracks: [], errors: [] };

  recordSearch(query);

  const features = await getSetting("app.features").catch(() => ({
    allowWebGuest: true,
    maintenance: false,
    resultLimit: 15,
    downloadsEnabled: true,
    fallbackEnabled: true,
  }));

  const ytQueries =
    features.fallbackEnabled !== false
      ? await youtubeCandidateQueries(query, { max: 2, signal: opts.signal, timeoutMs: 3500 }).catch(() => [])
      : [];

  const queries = uniqueQueries(query, ytQueries);
  const perProvider = Math.max(4, Math.min(15, Math.ceil((limit * 1.5) / Math.max(1, queries.length))));

  const [{ items: providerItems, errors }, dbHits] = await Promise.all([
    runProviderBatch(queries, perProvider, opts.signal),
    queryDbCandidates(query, limit),
  ]);

  const byKey = new Map<string, Track>();
  for (const row of dbHits) {
    byKey.set(`${row.provider}:${row.externalId}`, row);
  }

  for (const item of providerItems) {
    const key = `${item.provider}:${item.externalId}`;
    if (byKey.has(key)) continue;
    try {
      const saved = await upsertProviderTrack(item);
      if (saved && !saved.hidden) {
        byKey.set(`${saved.provider}:${saved.externalId}`, saved);
      }
    } catch (e) {
      log("warn", "provider", "Failed to persist provider track", {
        provider: item.provider,
        externalId: item.externalId,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  const candidates = [...byKey.values()];
  const ranked = rankByRelevance(query, candidates, (t) => ({
    title: t.title,
    artist: t.artist,
    album: t.album,
    downloadable: t.downloadable,
    archived: Boolean(t.fileHash),
    downloadCount: t.downloadCount,
  }));

  // Ensure popular/existing tracks aren't starved if needed
  void sql;
  return {
    tracks: ranked.slice(0, limit),
    errors,
  };
}
