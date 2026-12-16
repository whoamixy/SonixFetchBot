import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { tracks, type Track } from "@/db/schema";

export interface ProviderTrack {
  provider: string;
  externalId: string;
  title: string;
  artist: string;
  album?: string | null;
  durationSec?: number | null;
  sourceQuality?: string | null;
  fileBitrate?: number | null;
  downloadable: boolean;
  streamUrl?: string | null;
  downloadUrl?: string | null;
  sourceUrl?: string | null;
  artworkUrl?: string | null;
  license?: string | null;
}

function cleanStr(v: string | null | undefined, max: number, fallback = ""): string {
  const s = (v ?? "").replace(/\s+/g, " ").trim();
  return (s || fallback).slice(0, max);
}

export async function upsertProviderTrack(input: ProviderTrack): Promise<Track> {
  const provider = cleanStr(input.provider, 40, "unknown").toLowerCase();
  const externalId = cleanStr(input.externalId, 200);
  const title = cleanStr(input.title, 255, "Untitled Track");
  const artist = cleanStr(input.artist, 255, "Unknown Artist");
  const album = input.album ? cleanStr(input.album, 255) : null;
  const durationSec =
    typeof input.durationSec === "number" && Number.isFinite(input.durationSec) && input.durationSec > 0
      ? Math.round(input.durationSec)
      : null;
  const sourceQuality = input.sourceQuality ? cleanStr(input.sourceQuality, 64) : null;
  const fileBitrate =
    typeof input.fileBitrate === "number" && Number.isFinite(input.fileBitrate) && input.fileBitrate > 0
      ? Math.round(input.fileBitrate)
      : null;
  const downloadable = Boolean(input.downloadable);
  const streamUrl = input.streamUrl ? cleanStr(input.streamUrl, 1000) : null;
  const downloadUrl = input.downloadUrl ? cleanStr(input.downloadUrl, 1000) : null;
  const sourceUrl = input.sourceUrl ? cleanStr(input.sourceUrl, 1000) : null;
  const artworkUrl = input.artworkUrl ? cleanStr(input.artworkUrl, 1000) : null;
  const license = input.license ? cleanStr(input.license, 200) : null;

  const [row] = await db
    .insert(tracks)
    .values({
      provider,
      externalId,
      title,
      artist,
      album,
      durationSec,
      sourceQuality,
      fileBitrate,
      downloadable,
      streamUrl,
      downloadUrl,
      sourceUrl,
      artworkUrl,
      license,
    })
    .onConflictDoUpdate({
      target: [tracks.provider, tracks.externalId],
      set: {
        title,
        artist,
        album,
        durationSec,
        sourceQuality,
        fileBitrate,
        downloadable,
        streamUrl,
        downloadUrl,
        sourceUrl,
        artworkUrl,
        license,
      },
    })
    .returning();

  return row;
}

export async function getTrack(id: number): Promise<Track | null> {
  if (!Number.isInteger(id) || id <= 0) return null;
  const [row] = await db.select().from(tracks).where(eq(tracks.id, id)).limit(1);
  return row ?? null;
}

export async function popularTracks(limit = 8): Promise<Track[]> {
  const safeLimit = Math.max(1, Math.min(30, Math.floor(limit)));
  return db
    .select()
    .from(tracks)
    .where(and(eq(tracks.hidden, false), eq(tracks.downloadable, true)))
    .orderBy(desc(tracks.downloadCount), desc(tracks.id))
    .limit(safeLimit);
}
