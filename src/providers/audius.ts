/**
 * Audius adapter — decentralised streaming catalogue.
 * Streaming is always available for listening; downloads only for tracks
 * whose artist enabled download access.
 * Hardened: external ids are capped; queries are trimmed/capped.
 */
import { cfg } from "@/lib/config";
import { fetchJson } from "@/lib/http";
import { NotAuthorizedError, type CallOpts, type MusicProvider, type ProviderTrack } from "./types";

const BASE = "https://api.audius.co/v1";
const MAX_ID_LEN = 200;
const MAX_QUERY = 100;

interface AudiusRaw {
  id: string;
  title: string;
  duration?: number;
  permalink?: string;
  artwork?: Record<string, string> | null;
  user?: { name?: string; handle?: string };
  is_streamable?: boolean;
  is_downloadable?: boolean;
  access?: { stream?: boolean; download?: boolean };
  license?: string | null;
  genre?: string;
}

export function mapAudius(r: AudiusRaw): ProviderTrack {
  const downloadable = r.is_downloadable === true && r.access?.download !== false;
  return {
    provider: "audius",
    externalId: r.id,
    title: r.title,
    artist: r.user?.name || r.user?.handle || "Unknown artist",
    album: null,
    durationSec: r.duration ?? null,
    artworkUrl: r.artwork?.["480x480"] || r.artwork?.["150x150"] || null,
    sourceUrl: r.permalink ? `https://audius.co${r.permalink}` : `https://audius.co`,
    // Streaming is permitted by the Audius API for playback; it is NOT a download grant.
    previewUrl: r.is_streamable !== false && r.access?.stream !== false ? `${BASE}/tracks/${r.id}/stream?app_name=${encodeURIComponent(cfg().audiusAppName)}` : null,
    downloadable,
    license: r.license || (downloadable ? "Artist-enabled download" : null),
    licenseUrl: null,
    sourceQuality: "MP3 (stream-quality)",
  };
}

const app = () => `app_name=${encodeURIComponent(cfg().audiusAppName)}`;

function normQuery(q: string): string {
  return q.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY);
}

function validId(id: string): string {
  const t = id.trim();
  return !t || t.length > MAX_ID_LEN ? "" : t;
}

export const audius: MusicProvider = {
  key: "audius",
  name: "Audius",
  description: "Decentralised streaming catalogue. Streaming/preview always; downloads only for tracks whose artist enabled downloads.",
  capabilities: { search: true, metadata: true, artwork: true, preview: true, fullAudio: false, download: true },
  isConfigured: () => true,
  configHint: "No key required. Optionally set AUDIUS_APP_NAME.",

  async search(query: string, opts: CallOpts = {}) {
    const q = normQuery(query);
    if (!q) return [];
    const data = await fetchJson<{ data?: AudiusRaw[] }>(`${BASE}/tracks/search?query=${encodeURIComponent(q)}&limit=${opts.limit ?? 10}&${app()}`, {
      signal: opts.signal,
      timeoutMs: opts.timeoutMs,
    });
    return (data.data ?? []).map(mapAudius);
  },

  async getTrack(rawId: string, opts: CallOpts = {}) {
    const id = validId(rawId);
    if (!id) return null;
    const data = await fetchJson<{ data?: AudiusRaw }>(`${BASE}/tracks/${encodeURIComponent(id)}?${app()}`, { signal: opts.signal, timeoutMs: opts.timeoutMs });
    return data.data ? mapAudius(data.data) : null;
  },

  async resolveDownload(rawId: string, opts: CallOpts = {}) {
    const id = validId(rawId);
    if (!id) throw new NotAuthorizedError("Track id is invalid");
    const t = await this.getTrack(id, opts);
    if (!t) throw new NotAuthorizedError("Track not found at provider");
    if (!t.downloadable) throw new NotAuthorizedError("The artist has not enabled downloads for this track");
    return { url: `${BASE}/tracks/${encodeURIComponent(id)}/download?${app()}`, format: "mp3", license: t.license, licenseUrl: t.licenseUrl };
  },
};
