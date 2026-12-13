import { and, desc, eq, ilike, isNotNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { tracks, type Track } from "@/db/schema";
import type { ProviderTrack } from "@/providers/types";

export async function upsertProviderTrack(p: ProviderTrack): Promise<Track> {
  const values = {
    provider: p.provider,
    externalId: p.externalId,
    title: p.title.slice(0, 300),
    artist: (p.artist || "Unknown artist").slice(0, 300),
    album: p.album?.slice(0, 300) ?? null,
    durationSec: p.durationSec ?? null,
    artworkUrl: p.artworkUrl ?? null,
    sourceUrl: p.sourceUrl ?? null,
    previewUrl: p.previewUrl ?? null,
    downloadable: p.downloadable,
    license: p.license ?? null,
    licenseUrl: p.licenseUrl ?? null,
    sourceQuality: p.sourceQuality ?? null,
  };
  const [row] = await db
    .insert(tracks)
    .values(values)
    .onConflictDoUpdate({
      target: [tracks.provider, tracks.externalId],
      set: { ...values, updatedAt: new Date() },
    })
    .returning();
  return row;
}

export async function getTrack(id: number): Promise<Track | null> {
  if (!Number.isInteger(id)) return null;
  const [row] = await db.select().from(tracks).where(eq(tracks.id, id)).limit(1);
  return row ?? null;
}

export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}

export async function searchArchive(q: string, limit = 10): Promise<Track[]> {
  const p = likePattern(q);
  return db
    .select()
    .from(tracks)
    .where(and(isNotNull(tracks.fileHash), eq(tracks.hidden, false), or(ilike(tracks.title, p), ilike(tracks.artist, p), ilike(tracks.album, p))))
    .orderBy(desc(tracks.downloadCount))
    .limit(limit);
}

export async function popularTracks(limit = 10): Promise<Track[]> {
  return db
    .select()
    .from(tracks)
    .where(and(eq(tracks.hidden, false), eq(tracks.downloadable, true), sql`${tracks.downloadCount} > 0`))
    .orderBy(desc(tracks.downloadCount), desc(tracks.updatedAt))
    .limit(limit);
}

export async function recentTracks(limit = 10): Promise<Track[]> {
  return db
    .select()
    .from(tracks)
    .where(and(isNotNull(tracks.fileHash), eq(tracks.hidden, false)))
    .orderBy(desc(tracks.archivedAt))
    .limit(limit);
}

/** Public-safe view of a track (no file paths or hashes). */
export function publicTrack(t: Track) {
  return {
    id: t.id,
    provider: t.provider,
    title: t.title,
    artist: t.artist,
    album: t.album,
    durationSec: t.durationSec,
    artworkUrl: t.artworkUrl,
    sourceUrl: t.sourceUrl,
    downloadable: t.downloadable,
    canPlay: !!(t.fileHash || t.previewUrl),
    license: t.license,
    licenseUrl: t.licenseUrl,
    sourceQuality: t.sourceQuality,
    archived: !!t.fileHash,
    fileFormat: t.fileFormat,
    fileBitrate: t.fileBitrate,
    downloadCount: t.downloadCount,
  };
}
