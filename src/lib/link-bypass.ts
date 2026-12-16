import { assertFileUrlAllowed } from "@/lib/security";
import { enabledAdapters, getAdapter } from "@/providers/registry";
import { NotAuthorizedError, type MusicProvider, type ProviderTrack } from "@/providers/types";

export type LinkPlatform = "jamendo" | "audius" | "internetarchive";

export const MAX_QUERY_LEN = 100;
export const MAX_LINK_LEN = 2048;
const LINK_RE = /https?:\/\/[^\s<>"']+/i;

const NOISE_TAGS_RE =
  /\b(official\s*(music\s*)?(video|audio|lyric(s)?)|lyric(s)?\s*video|hd|hq|4k|8k|audio\s*only|full\s*(song|track|audio)|visualizer|slowed(\s*\+\s*reverb)?|sped\s*up|nightcore)\b/gi;

export function normalizeQuery(raw: string, maxLen = MAX_QUERY_LEN): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

export function cleanMatchText(raw: string, maxLen = 80): string {
  const cleaned = raw
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(NOISE_TAGS_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
  return normalizeQuery(cleaned || raw, maxLen);
}

export function dedupeKey(title: string, artist: string): string {
  return `${cleanMatchText(title, 100)}|${cleanMatchText(artist, 100)}`
    .toLowerCase()
    .replace(/[^\p{L}\p{N}|]/gu, "");
}

export interface ParsedInput {
  kind: "link" | "query";
  platform?: LinkPlatform | null;
  host?: string;
  url?: string;
  externalId?: string;
  isAlbumHint?: boolean;
  query?: string;
  reason?: string;
}

export function parseInput(text: string): ParsedInput {
  const raw = text.trim();
  if (!raw) return { kind: "query", query: "" };
  const m = LINK_RE.exec(raw);
  if (!m) return { kind: "query", query: normalizeQuery(raw) };

  const cleaned = m[0].replace(/[)\].,;:>]+$/, "");
  if (cleaned.length > MAX_LINK_LEN) {
    return { kind: "query", query: normalizeQuery(raw), reason: "link_too_long" };
  }

  let u: URL;
  try {
    u = new URL(cleaned);
  } catch {
    return { kind: "query", query: normalizeQuery(raw) };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return { kind: "query", query: normalizeQuery(raw) };
  }

  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const isAlbumHint = /\/(album|albums|playlist|set|sets)\b/i.test(u.pathname);

  if (host === "jamendo.com") {
    const id = u.pathname.match(/track\/(\d{1,20})/i)?.[1] ?? u.pathname.match(/(\d{1,20})/)?.[1];
    return { kind: "link", platform: "jamendo", url: cleaned, host, externalId: id, isAlbumHint };
  }
  if (host === "audius.co" || host === "audius.fm") {
    const id =
      u.pathname.match(/track\/([^?#/\s]{4,100})/i)?.[1] ??
      u.pathname.match(/\/([A-Za-z0-9_-]{4,100})(?:\/|$)/i)?.[1];
    return { kind: "link", platform: "audius", url: cleaned, host, externalId: id, isAlbumHint };
  }
  if (host === "archive.org" || host === "web.archive.org") {
    if (host === "web.archive.org") {
      const wrapped = /^\/web\/(\d{4,14})\/?(.+)$/.exec(u.pathname);
      if (wrapped) {
        let innerId = "";
        try {
          const inner = new URL(wrapped[2]);
          const innerHost = inner.hostname.toLowerCase().replace(/^www\./, "");
          if (innerHost === "archive.org") {
            innerId = inner.pathname.startsWith("/details/")
              ? (inner.pathname.split("/")[2] ?? "")
              : (inner.pathname.split("/").filter(Boolean)[0] ?? "");
          }
        } catch {
          innerId = "";
        }
        if (!innerId) {
          return { kind: "link", platform: null, url: cleaned, host, isAlbumHint, reason: "not_supported_platform" };
        }
        try {
          return {
            kind: "link",
            platform: "internetarchive",
            url: cleaned,
            host,
            isAlbumHint,
            externalId: decodeURIComponent(innerId).slice(0, 200) || undefined,
          };
        } catch {
          return { kind: "link", platform: "internetarchive", url: cleaned, host, isAlbumHint };
        }
      }
      return { kind: "link", platform: null, url: cleaned, host, isAlbumHint, reason: "not_supported_platform" };
    }
    const idRaw = u.pathname.startsWith("/details/")
      ? (u.pathname.split("/")[2] ?? "")
      : (u.pathname.split("/").filter(Boolean)[0] ?? "");
    try {
      return {
        kind: "link",
        platform: "internetarchive",
        url: cleaned,
        host,
        isAlbumHint,
        externalId: decodeURIComponent(idRaw).slice(0, 200) || undefined,
      };
    } catch {
      return { kind: "link", platform: "internetarchive", url: cleaned, host, isAlbumHint };
    }
  }

  return { kind: "link", platform: null, url: cleaned, host, isAlbumHint };
}

export async function resolveLinkToTrack(
  input: ParsedInput,
  opts: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<ProviderTrack | null> {
  if (input.kind !== "link" || !input.platform || !input.externalId) return null;
  const adapter = getAdapter(input.platform);
  if (!adapter || !adapter.isConfigured()) return null;
  try {
    return await adapter.getTrack(input.externalId, {
      signal: opts.signal,
      timeoutMs: opts.timeoutMs ?? 6000,
    });
  } catch {
    return null;
  }
}

export interface AttemptLog {
  provider: string;
  via: "direct" | "fallback";
  ok: boolean;
  reason?: string;
  permanent: boolean;
  latencyMs: number;
}

export interface ResolvedCandidate {
  adapter: MusicProvider;
  remote: { provider: string; externalId: string };
  url: string;
  format?: string;
  license?: string | null;
  licenseUrl?: string | null;
  via: "direct" | "fallback";
}

function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message.slice(0, 300);
  return String(e).slice(0, 300);
}

function isProtectedPermanent(e: unknown): boolean {
  return e instanceof NotAuthorizedError;
}

function pushCandidate(list: ResolvedCandidate[], item: ResolvedCandidate): void {
  const exists = list.some(
    (c) =>
      (c.remote.provider === item.remote.provider && c.remote.externalId === item.remote.externalId) ||
      c.url === item.url,
  );
  if (!exists && item.url) list.push(item);
}

export async function buildDownloadCandidates(opts: {
  providerKey: string;
  externalId: string;
  trackMeta?: { title: string; artist?: string | null; album?: string | null };
  signal?: AbortSignal;
  timeoutMs?: number;
  maxFallbacks?: number;
  fallbackEnabled?: boolean;
}): Promise<{ candidates: ResolvedCandidate[]; attempts: AttemptLog[] }> {
  const timeoutMs = opts.timeoutMs ?? 8500;
  const maxFallbacks = opts.maxFallbacks ?? 4;
  const attempts: AttemptLog[] = [];
  const candidates: ResolvedCandidate[] = [];
  const t0 = Date.now();

  const direct = getAdapter(opts.providerKey);
  if (direct && direct.isConfigured()) {
    try {
      const auth = await direct.resolveDownload(opts.externalId, { signal: opts.signal, timeoutMs });
      if (opts.signal?.aborted) {
        return {
          candidates,
          attempts: [
            ...attempts,
            { provider: direct.key, via: "direct", ok: false, reason: "aborted", permanent: false, latencyMs: Date.now() - t0 },
          ],
        };
      }
      if (auth?.url) {
        pushCandidate(candidates, {
          adapter: direct,
          remote: { provider: direct.key, externalId: opts.externalId },
          url: auth.url,
          format: auth.format,
          license: auth.license ?? null,
          licenseUrl: auth.licenseUrl ?? null,
          via: "direct",
        });
        attempts.push({ provider: direct.key, via: "direct", ok: true, permanent: false, latencyMs: Date.now() - t0 });
        return { candidates, attempts };
      }
    } catch (e) {
      if (opts.signal?.aborted) {
        return {
          candidates,
          attempts: [
            ...attempts,
            { provider: direct.key, via: "direct", ok: false, reason: "aborted", permanent: false, latencyMs: Date.now() - t0 },
          ],
        };
      }
      attempts.push({
        provider: direct.key,
        via: "direct",
        ok: false,
        reason: errMsg(e),
        permanent: isProtectedPermanent(e),
        latencyMs: Date.now() - t0,
      });
    }
  } else {
    attempts.push({
      provider: opts.providerKey,
      via: "direct",
      ok: false,
      reason: "direct provider not available",
      permanent: true,
      latencyMs: Date.now() - t0,
    });
  }

  if (opts.signal?.aborted) return { candidates, attempts };
  if (opts.fallbackEnabled === false) {
    attempts.push({
      provider: "fallback",
      via: "fallback",
      ok: false,
      reason: "fallbacks disabled by admin",
      permanent: true,
      latencyMs: Date.now() - t0,
    });
    return { candidates, attempts };
  }

  const meta = opts.trackMeta;
  if (!meta?.title) return { candidates, attempts };

  let fallbackList: { adapter: MusicProvider }[] = [];
  try {
    fallbackList = (await enabledAdapters())
      .filter((d) => d.adapter.key !== opts.providerKey)
      .slice(0, maxFallbacks);
  } catch {
    return { candidates, attempts };
  }
  if (!fallbackList.length) return { candidates, attempts };

  const fullQuery = cleanMatchText([meta.title, meta.artist].filter(Boolean).join(" "), 80);
  const titleQuery = cleanMatchText(meta.title, 60);
  const queries = Array.from(new Set([fullQuery, titleQuery].filter((q) => q.length >= 2)));
  if (!queries.length) return { candidates, attempts };

  const target = dedupeKey(meta.title, meta.artist ?? "");
  const cleanTitle = cleanMatchText(meta.title, 100).toLowerCase();

  async function resolveFromAdapter(adapter: MusicProvider, query: string): Promise<ResolvedCandidate | null> {
    const found = await adapter.search(query, {
      limit: 6,
      timeoutMs: Math.min(timeoutMs, 6500),
      signal: opts.signal,
    });
    if (!found.length) return null;

    const exact = found.find((f) => dedupeKey(f.title, f.artist) === target);
    const titleMatch = found.find((f) => cleanMatchText(f.title, 100).toLowerCase() === cleanTitle);
    const ordered = [exact, titleMatch, ...found].filter((x): x is ProviderTrack => Boolean(x));

    for (const match of ordered.slice(0, 3)) {
      if (opts.signal?.aborted) return null;
      try {
        const auth = await adapter.resolveDownload(match.externalId, {
          signal: opts.signal,
          timeoutMs: Math.min(timeoutMs, 7000),
        });
        if (auth?.url) {
          return {
            adapter,
            remote: { provider: adapter.key, externalId: match.externalId },
            url: auth.url,
            format: auth.format,
            license: auth.license ?? match.license ?? null,
            licenseUrl: auth.licenseUrl ?? match.licenseUrl ?? null,
            via: "fallback",
          };
        }
      } catch {
        // try next match
      }
    }
    return null;
  }

  async function attemptFallback(adapter: MusicProvider): Promise<{ items: ResolvedCandidate[]; attempts: AttemptLog[] }> {
    const sub: AttemptLog[] = [];
    const items: ResolvedCandidate[] = [];
    if (opts.signal?.aborted) return { items, attempts: sub };

    for (const q of queries) {
      if (opts.signal?.aborted) break;
      let resolved: ResolvedCandidate | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (opts.signal?.aborted) break;
        try {
          resolved = await resolveFromAdapter(adapter, q);
          sub.push({
            provider: adapter.key,
            via: "fallback",
            ok: Boolean(resolved),
            reason: resolved ? undefined : `no match for "${q}"`,
            permanent: false,
            latencyMs: Date.now() - t0,
          });
          break;
        } catch (e) {
          const perm = isProtectedPermanent(e);
          sub.push({
            provider: adapter.key,
            via: "fallback",
            ok: false,
            reason: errMsg(e),
            permanent: perm,
            latencyMs: Date.now() - t0,
          });
          if (perm) return { items, attempts: sub };
          if (attempt === 1) break;
          await new Promise<void>((r) => setTimeout(r, 150 * 2 ** attempt + Math.random() * 60));
        }
      }
      if (resolved) {
        items.push(resolved);
        break;
      }
    }
    return { items, attempts: sub };
  }

  const settled = await Promise.allSettled(
    fallbackList.map(async ({ adapter }) => {
      if (opts.signal?.aborted) throw new Error("Aborted");
      return attemptFallback(adapter);
    }),
  );

  for (let i = 0; i < fallbackList.length; i++) {
    const res = settled[i];
    if (res.status === "fulfilled") {
      attempts.push(...res.value.attempts);
      for (const item of res.value.items) {
        pushCandidate(candidates, item);
      }
    } else {
      attempts.push({
        provider: fallbackList[i].adapter.key,
        via: "fallback",
        ok: false,
        reason: errMsg((res as PromiseRejectedResult).reason),
        permanent: false,
        latencyMs: Date.now() - t0,
      });
    }
  }

  return { candidates, attempts };
}

export interface ExternalLinkMeta {
  title: string;
  artist?: string;
  album?: string;
  isAlbum?: boolean;
  /** Extracted track titles when a page lists multiple tracks (e.g. an album). */
  trackTitles?: string[];
  source: "music-tag" | "og:title" | "title-tag";
}

const LINK_UA = "TelegramMusicPlatform/1.0 (+open-licensed music search)";
const MAX_HTML_BYTES = 600 * 1024;
const MAX_REDIRECTS = 5;

function isHtml(res: Response): boolean {
  const ct = res.headers.get("content-type") ?? "";
  return /text\/html|application\/xhtml\+xml/i.test(ct);
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]{1,6});?/g, (_m, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#(\d{1,7});?/g, (_m, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

async function readCappedText(res: Response, maxBytes: number): Promise<string> {
  const len = Number(res.headers.get("content-length")) || 0;
  if (len > maxBytes) throw new Error("HTML too large");
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) throw new Error("HTML too large");
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf-8");
}

async function safeFetchHtml(
  url: string,
  opts: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<Response | null> {
  const timeoutMs = opts.timeoutMs ?? 8000;
  let current = url;
  for (let hop = 0; hop < MAX_REDIRECTS; hop++) {
    let u: URL;
    try {
      u = assertFileUrlAllowed(current);
    } catch {
      return null;
    }
    const signals = [AbortSignal.timeout(timeoutMs)];
    if (opts.signal) signals.push(opts.signal);
    const res = await fetch(u.toString(), {
      redirect: "manual",
      signal: AbortSignal.any(signals),
      headers: { "User-Agent": LINK_UA, Accept: "text/html,application/xhtml+xml" },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      try {
        const next = new URL(res.headers.get("location") as string, u);
        if (!next.toString().startsWith("http")) return null;
        current = next.toString();
        continue;
      } catch {
        return null;
      }
    }
    return res;
  }
  return null;
}

const TITLE_TAG_RE = /<title[^>]*>([\s\S]*?)<\/title>/i;

function findMeta(html: string, keys: string[]): string | null {
  const tagRe = /<meta\s+([^>]*)>/gi;
  let m: RegExpExecArray | null;
  const wanted = new Set(keys.map((k) => k.toLowerCase()));
  while ((m = tagRe.exec(html))) {
    const block = m[1];
    const propMatch = /(?:property|name)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(block);
    const prop = propMatch?.[1] ?? propMatch?.[2] ?? propMatch?.[3];
    if (!prop || !wanted.has(prop.toLowerCase())) continue;
    const contentMatch = /content\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(block);
    const val = contentMatch?.[1] ?? contentMatch?.[2] ?? contentMatch?.[3];
    if (val !== undefined) return val;
  }
  return null;
}

function extractTrackTitlesFromHtml(html: string, limit = 12): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const re = /<meta\s+[^>]*property\s*=\s*["']music:song:disc["'][^>]*>|<a\s+[^>]*href\s*=\s*["'][^"']*\/track\/[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && found.length < limit) {
    const rawText = m[1] ? decodeEntities(m[1].replace(/<[^>]+>/g, " ")).trim() : "";
    const cleaned = cleanMatchText(rawText, 90);
    if (cleaned.length >= 2) {
      const k = cleaned.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        found.push(cleaned);
      }
    }
  }
  return found;
}

function stripSiteSuffixes(raw: string): string {
  const m = /^(.{3,120}?)\s*[|\-—:]\s*([\w .+\-]{2,30})$/.exec(raw);
  if (m && !/^(live|official|feat|mic|live video|original|hd|lyrics|audio)$/i.test(m[2].trim())) {
    return m[1].trim();
  }
  return raw;
}

export async function fetchLinkMetadata(
  url: string,
  opts: { timeoutMs?: number; maxBytes?: number; signal?: AbortSignal } = {},
): Promise<ExternalLinkMeta | null> {
  const maxBytes = opts.maxBytes ?? MAX_HTML_BYTES;
  try {
    const res = await safeFetchHtml(url, { timeoutMs: opts.timeoutMs, signal: opts.signal });
    if (!res || !res.ok || !isHtml(res)) return null;
    const len = Number(res.headers.get("content-length")) || 0;
    if (len > maxBytes) return null;
    const html = await readCappedText(res, maxBytes);
    if (!html || html.length < 100) return null;

    const ogType = findMeta(html, ["og:type"])?.toLowerCase() ?? "";
    const isAlbum = ogType.includes("album") || ogType.includes("playlist") || /\/(album|albums|playlist)\b/i.test(url);

    const artist = findMeta(html, ["music:artist", "music:creators", "og:music:artist"]);
    const album = findMeta(html, ["music:album", "og:music:album"]);
    const titleRaw = findMeta(html, ["music:title", "og:title"]) ?? TITLE_TAG_RE.exec(html)?.[1];
    if (!titleRaw) return null;

    const title = decodeEntities(titleRaw).replace(/\s+/g, " ").trim();
    const clean = stripSiteSuffixes(title).trim();
    if (clean.length < 2) return null;

    const artistClean = artist ? decodeEntities(artist).replace(/\s+/g, " ").trim() : undefined;
    const albumClean = album ? decodeEntities(album).replace(/\s+/g, " ").trim() : undefined;
    const trackTitles = isAlbum ? extractTrackTitlesFromHtml(html, 12) : undefined;

    return {
      title: clean.slice(0, 200),
      artist: artistClean ? artistClean.slice(0, 200) : undefined,
      album: albumClean ? albumClean.slice(0, 200) : undefined,
      isAlbum,
      trackTitles: trackTitles?.length ? trackTitles : undefined,
      source: findMeta(html, ["music:artist", "music:creators", "music:title"])
        ? "music-tag"
        : findMeta(html, ["og:title"])
          ? "og:title"
          : "title-tag",
    };
  } catch {
    return null;
  }
}

export function buildLinkQuery(meta: ExternalLinkMeta): string {
  const parts = [meta.title, meta.artist, meta.album].filter(Boolean) as string[];
  return cleanMatchText(parts.join(" "), 100);
}

export interface ExternalLinkOutcome {
  kind: "track" | "album" | "search" | "query";
  track?: ProviderTrack;
  albumTracks?: ProviderTrack[];
  albumQueries?: string[];
  query?: string;
  meta?: ExternalLinkMeta | null;
  url?: string;
  host?: string;
  degraded?: boolean;
}

const SLUG_DROP_TOKENS = new Set([
  "watch", "v", "track", "song", "video", "listen", "play", "embed", "share", "music",
  "p", "e", "i", "j", "m", "audio", "clip", "live", "album", "playlist", "artist",
]);

function queryFromUrl(raw: string): string {
  try {
    const u = new URL(raw);
    const segments = u.pathname.split("/").filter(Boolean);
    const last = segments[segments.length - 1] ?? "";
    const slug = last.replace(/\.[a-z0-9]{2,5}$/i, "");
    const tokens = slug
      .split(/[^a-zA-Z0-9]+/g)
      .map((t) => t.trim())
      .filter(Boolean)
      .filter((t) => !/^\d+$/.test(t) && !SLUG_DROP_TOKENS.has(t.toLowerCase()));
    const query = new URLSearchParams(u.search);
    const paramTitle = query.get("title") ?? query.get("name") ?? query.get("q") ?? query.get("query");
    if (paramTitle && /[a-zA-Z]{3,}/.test(paramTitle)) tokens.push(paramTitle.trim());
    return cleanMatchText(tokens.join(" "), 100);
  } catch {
    return "";
  }
}

export async function resolveExternalLink(
  text: string,
  opts: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<ExternalLinkOutcome> {
  const input = parseInput(text);
  if (input.kind !== "link") return { kind: "query", query: normalizeQuery(text) };
  const rawUrl = input.url;

  if (input.platform && input.externalId && getAdapter(input.platform)?.isConfigured()) {
    const t = await resolveLinkToTrack(input, { signal: opts.signal, timeoutMs: opts.timeoutMs ?? 6000 });
    if (t) return { kind: "track", track: t, url: rawUrl, host: input.host };
  }

  if (!rawUrl) return { kind: "query", query: normalizeQuery(text) };

  try {
    const meta = await fetchLinkMetadata(rawUrl, { timeoutMs: opts.timeoutMs ?? 8000, signal: opts.signal });
    if (meta) {
      if (meta.isAlbum || input.isAlbumHint) {
        const queries = (meta.trackTitles?.length ? meta.trackTitles : [meta.title])
          .map((t) => cleanMatchText([t, meta.artist, meta.album].filter(Boolean).join(" "), 100))
          .filter((q) => q.length >= 2)
          .slice(0, 10);
        if (queries.length) {
          return { kind: "album", albumQueries: queries, query: buildLinkQuery(meta), meta, url: rawUrl, host: input.host };
        }
      }
      const query = buildLinkQuery(meta);
      if (query.length >= 2) return { kind: "search", query, meta, url: rawUrl, host: input.host };
      if (meta.title.length >= 2) {
        return { kind: "search", query: cleanMatchText(meta.title, 100), meta, url: rawUrl, host: input.host };
      }
    }
  } catch {
    // degrade cleanly to slug/query
  }

  const derived = queryFromUrl(rawUrl);
  if (derived.length >= 2) {
    return { kind: "search", query: derived, url: rawUrl, host: input.host, degraded: true };
  }

  return { kind: "query", query: normalizeQuery(text), url: rawUrl, host: input.host };
}
