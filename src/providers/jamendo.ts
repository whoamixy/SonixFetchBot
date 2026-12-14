/**
 * Jamendo adapter — open-licensed tracks.
 * Hardened: external ids must be strictly numeric; queries are trimmed/capped.
 * Only tracks with an explicit `audiodownload_allowed` grant + a license URL are downloadable.
 */
import { cfg } from "@/lib/config";
import { fetchJson } from "@/lib/http";
import { NotAuthorizedError, type CallOpts, type MusicProvider, type ProviderTrack } from "./types";

const BASE = "https://api.jamendo.com/v3.0";
const ID_RE = /^\d{1,20}$/;
const MAX_QUERY = 100;

interface JamendoRaw {
  id: string | number;
  name: string;
  duration?: number;
  artist_name?: string;
  album_name?: string;
  image?: string;
  album_image?: string;
  audio?: string;
  audiodownload?: string;
  audiodownload_allowed?: boolean;
  license_ccurl?: string;
  shareurl?: string;
}

export function mapJamendo(r: JamendoRaw): ProviderTrack {
  const allowed = r.audiodownload_allowed === true && !!r.audiodownload;
  const licenseUrl = r.license_ccurl || null;
  return {
    provider: "jamendo",
    externalId: String(r.id),
    title: r.name,
    artist: r.artist_name || "Unknown artist",
    album: r.album_name || null,
    durationSec: r.duration ?? null,
    artworkUrl: r.image || r.album_image || null,
    sourceUrl: r.shareurl || `https://www.jamendo.com/track/${r.id}`,
    previewUrl: r.audio || null,
    downloadable: allowed && !!licenseUrl,
    license: licenseUrl ? licenseFromUrl(licenseUrl) : null,
    licenseUrl,
    sourceQuality: "MP3 (VBR)",
  };
}

export function licenseFromUrl(url: string): string {
  const m = url.match(/creativecommons\.org\/(licenses|publicdomain)\/([a-z\-]+)\/?([\d.]*)/i);
  if (!m) return "Open license";
  if (m[1] === "publicdomain") return `CC ${m[2].toUpperCase()}`;
  return `CC ${m[2].toUpperCase()} ${m[3]}`.trim();
}

/** Normalise a search query: collapse whitespace, trim, cap. Never throws. */
function normQuery(q: string): string {
  return q.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY);
}

function params(extra: Record<string, string>) {
  return new URLSearchParams({ client_id: cfg().jamendoClientId, format: "json", audiodlformat: "mp32", imagesize: "300", ...extra });
}

export const jamendo: MusicProvider = {
  key: "jamendo",
  name: "Jamendo",
  description: "Independent artists under Creative Commons licenses. Full tracks, download when the artist allows it.",
  capabilities: { search: true, metadata: true, artwork: true, preview: true, fullAudio: true, download: true },
  configHint: "Requires JAMENDO_CLIENT_ID (free at developer.jamendo.com).",
  isConfigured: () => !!cfg().jamendoClientId,

  async search(query: string, opts: CallOpts = {}) {
    const q = normQuery(query);
    if (!q) return [];
    const data = await fetchJson<{ results?: JamendoRaw[] }>(
      `${BASE}/tracks/?${params({ search: q, limit: String(opts.limit ?? 10), include: "licenses", order: "relevance" })}`,
      { signal: opts.signal, timeoutMs: opts.timeoutMs },
    );
    return (data.results ?? []).map(mapJamendo);
  },

  async getTrack(rawId: string, opts: CallOpts = {}) {
    const id = rawId.trim();
    if (!ID_RE.test(id)) return null; // garbage / wrong shape → no network call
    const data = await fetchJson<{ results?: JamendoRaw[] }>(`${BASE}/tracks/?${params({ id, include: "licenses" })}`, { signal: opts.signal, timeoutMs: opts.timeoutMs });
    return data.results?.[0] ? mapJamendo(data.results[0]) : null;
  },

  async resolveDownload(rawId: string, opts: CallOpts = {}) {
    const id = rawId.trim();
    if (!ID_RE.test(id)) throw new NotAuthorizedError("Track id is invalid");
    const data = await fetchJson<{ results?: JamendoRaw[] }>(`${BASE}/tracks/?${params({ id, include: "licenses" })}`, { signal: opts.signal, timeoutMs: opts.timeoutMs });
    const raw = data.results?.[0];
    if (!raw) throw new NotAuthorizedError("Track not found at provider");
    const t = mapJamendo(raw);
    if (!t.downloadable || !raw.audiodownload) throw new NotAuthorizedError("The artist does not allow downloading this track");
    return { url: raw.audiodownload, format: "mp3", license: t.license, licenseUrl: t.licenseUrl };
  },
};
