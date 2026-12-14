/**
 * Internet Archive adapter — public-domain / Creative-Commons items only.
 * Hardened: external ids are capped and sanitised; resolveDownload re-checks the license.
 */
import { fetchJson } from "@/lib/http";
import { licenseFromUrl } from "./jamendo";
import { NotAuthorizedError, type CallOpts, type MusicProvider, type ProviderTrack } from "./types";

interface IaDoc {
  identifier: string;
  title?: string | string[];
  creator?: string | string[];
  licenseurl?: string | string[];
}

interface IaFile {
  name: string;
  format?: string;
  length?: string;
  size?: string;
  source?: string;
}

const MAX_ID_LEN = 200;

const first = (v?: string | string[]) => (Array.isArray(v) ? v[0] : v);

/** Strip Lucene operators from user input to keep the query predictable. */
export function sanitizeQuery(q: string): string {
  return q.replace(/[^\p{L}\p{N}\s'\-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 100);
}

/** Validate a raw external id before any network use. */
function validId(id: string): string {
  const t = id.trim();
  if (!t || t.length > MAX_ID_LEN) return "";
  return t;
}

export function mapIa(d: IaDoc): ProviderTrack {
  const licenseUrl = first(d.licenseurl) || null;
  return {
    provider: "internetarchive",
    externalId: d.identifier,
    title: first(d.title) || d.identifier,
    artist: first(d.creator) || "Unknown artist",
    album: null,
    durationSec: null,
    artworkUrl: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
    sourceUrl: `https://archive.org/details/${encodeURIComponent(d.identifier)}`,
    previewUrl: null,
    // Search is restricted to CC / public-domain licensed items.
    downloadable: !!licenseUrl,
    license: licenseUrl ? (licenseUrl.includes("publicdomain") ? "Public Domain" : licenseFromUrl(licenseUrl)) : null,
    licenseUrl,
    sourceQuality: "MP3 (as uploaded)",
  };
}

const AUDIO_PRIORITY = ["VBR MP3", "MP3", "128Kbps MP3", "64Kbps MP3", "Ogg Vorbis"];

export function pickAudioFile(files: IaFile[]): IaFile | null {
  const candidates = files.filter((f) => f.format && AUDIO_PRIORITY.includes(f.format) && !/\.(m3u|xml|json)$/i.test(f.name));
  candidates.sort((a, b) => AUDIO_PRIORITY.indexOf(a.format!) - AUDIO_PRIORITY.indexOf(b.format!) || (a.source === "original" ? -1 : 1));
  return candidates[0] ?? null;
}

async function metadata(id: string, opts: CallOpts) {
  return fetchJson<{ files?: IaFile[]; metadata?: { title?: string | string[]; creator?: string | string[]; licenseurl?: string } }>(
    `https://archive.org/metadata/${encodeURIComponent(id)}`,
    { signal: opts.signal, timeoutMs: opts.timeoutMs ?? 10000 },
  );
}

export const internetarchive: MusicProvider = {
  key: "internetarchive",
  name: "Internet Archive",
  description: "Public-domain and Creative-Commons audio from the Internet Archive (only items with a CC/public-domain license are searched).",
  capabilities: { search: true, metadata: true, artwork: true, preview: false, fullAudio: true, download: true },
  isConfigured: () => true,
  configHint: "No key required.",

  async search(query: string, opts: CallOpts = {}) {
    const q = sanitizeQuery(query);
    if (!q) return [];
    const lucene = `(${q}) AND mediatype:audio AND (licenseurl:*creativecommons.org* OR licenseurl:*publicdomain*)`;
    const url =
      `https://archive.org/advancedsearch.php?q=${encodeURIComponent(lucene)}` +
      `&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=licenseurl&sort[]=downloads+desc&rows=${opts.limit ?? 8}&output=json`;
    const data = await fetchJson<{ response?: { docs?: IaDoc[] } }>(url, { signal: opts.signal, timeoutMs: opts.timeoutMs });
    return (data.response?.docs ?? []).map(mapIa);
  },

  async getTrack(rawId: string, opts: CallOpts = {}) {
    const id = validId(rawId);
    if (!id) return null;
    const m = await metadata(id, opts);
    if (!m.metadata) return null;
    const t = mapIa({ identifier: id, title: m.metadata.title, creator: m.metadata.creator, licenseurl: m.metadata.licenseurl });
    const f = pickAudioFile(m.files ?? []);
    t.durationSec = f?.length ? Math.round(parseFloat(f.length)) || null : null;
    t.downloadable = t.downloadable && !!f;
    return t;
  },

  async resolveDownload(rawId: string, opts: CallOpts = {}) {
    const id = validId(rawId);
    if (!id) throw new NotAuthorizedError("Item id is invalid");
    const m = await metadata(id, opts);
    const licenseUrl = m.metadata?.licenseurl || null;
    // Re-check the license at resolve time — search-time filtering alone is not enough.
    if (!licenseUrl || !/creativecommons\.org|publicdomain/i.test(licenseUrl)) throw new NotAuthorizedError("Item has no open license");
    const f = pickAudioFile(m.files ?? []);
    if (!f) throw new NotAuthorizedError("No audio file found in this item");
    return {
      url: `https://archive.org/download/${encodeURIComponent(id)}/${f.name.split("/").map(encodeURIComponent).join("/")}`,
      format: f.format === "Ogg Vorbis" ? "ogg" : "mp3",
      license: licenseUrl.includes("publicdomain") ? "Public Domain" : licenseFromUrl(licenseUrl),
      licenseUrl,
    };
  },
};
