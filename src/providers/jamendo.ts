import { httpFetch } from "@/lib/http";
import type { ProviderTrack } from "@/services/tracks";

interface JamendoTrackItem {
  id?: string | number;
  name?: string;
  artist_name?: string;
  album_name?: string;
  duration?: number;
  audio?: string;
  audiodownload?: string;
  audiodownload_allowed?: boolean;
  shareurl?: string;
  image?: string;
  license_ccurl?: string;
}

interface JamendoResponse {
  results?: JamendoTrackItem[];
}

export async function searchJamendo(
  query: string,
  opts: { limit?: number; signal?: AbortSignal } = {},
): Promise<ProviderTrack[]> {
  const cleanQuery = query.replace(/\s+/g, " ").trim();
  if (!cleanQuery) return [];

  const limit = Math.max(1, Math.min(25, opts.limit ?? 10));
  const clientId = process.env.JAMENDO_CLIENT_ID?.trim() || "56d30c95";

  const params = new URLSearchParams({
    client_id: clientId,
    format: "json",
    limit: String(limit),
    search: cleanQuery,
    include: "licenses",
  });

  const url = `https://api.jamendo.com/v3.0/tracks/?${params.toString()}`;
  const res = await httpFetch(url, {
    signal: opts.signal,
    timeoutMs: 10_000,
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Jamendo HTTP ${res.status}`);
  }

  const data = (await res.json().catch(() => null)) as JamendoResponse | null;
  const items = Array.isArray(data?.results) ? data.results : [];

  const out: ProviderTrack[] = [];
  for (const item of items) {
    const id = item.id !== undefined ? String(item.id).trim() : "";
    const title = (item.name ?? "").trim();
    const artist = (item.artist_name ?? "").trim();
    if (!id || !title) continue;

    const streamUrl = typeof item.audio === "string" && item.audio.trim() ? item.audio.trim() : null;
    const rawDl = typeof item.audiodownload === "string" && item.audiodownload.trim() ? item.audiodownload.trim() : null;
    const downloadable = Boolean(item.audiodownload_allowed && (rawDl || streamUrl));
    const downloadUrl = downloadable ? rawDl ?? streamUrl : null;

    out.push({
      provider: "jamendo",
      externalId: id,
      title,
      artist: artist || "Unknown Artist",
      album: typeof item.album_name === "string" && item.album_name.trim() ? item.album_name.trim() : null,
      durationSec: typeof item.duration === "number" && item.duration > 0 ? Math.round(item.duration) : null,
      sourceQuality: downloadable ? "MP3 / OGG" : "Preview",
      fileBitrate: downloadable ? 192 : 96,
      downloadable,
      streamUrl,
      downloadUrl,
      sourceUrl: typeof item.shareurl === "string" && item.shareurl.trim() ? item.shareurl.trim() : null,
      artworkUrl: typeof item.image === "string" && item.image.trim() ? item.image.trim() : null,
      license: typeof item.license_ccurl === "string" && item.license_ccurl.trim() ? item.license_ccurl.trim() : "Creative Commons",
    });
  }

  return out;
}
