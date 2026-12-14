/**
 * Multi-source track/link resolver, normalizer & fallback engine.
 *
 * This module is the single place that knows how user-submitted text is turned
 * into either a direct track link (jamendo / audius / archive.org) or a plain
 * search query, and how an already-known track is resolved to an authorised
 * download source. Everything downstream (bot handlers, API routes, worker)
 * goes through it instead of re-parsing links and talking to providers ad hoc.
 *
 * Guarantees:
 *  - Pure parsing/normalisation never throws.
 *  - Unsupported platforms are never refused up-front: the caller extracts song
 *    metadata via fetchLinkMetadata() (SSRF-safe redirect-walked fetch with size
 *    caps) and searches licensed sources — it must never fetch from the
 *    platform itself or download media from it.
 *  - Direct route first (the linked / stored provider). Fallback route second:
 *    other enabled adapters are searched for the same track (same dedupe key)
 *    when the direct route stalls, blocks, 403/429-s or fails.
 *  - Per-attempt timeouts + abort signals, bounded fallback depth, deduplication.
 *  - The engine never invents a source: if nothing authorised works, callers
 *    degrade honestly (listen-only, retry later, or fail with the real reason).
 */

import { assertFileUrlAllowed } from "@/lib/security";
import { enabledAdapters, getAdapter } from "@/providers/registry";
import { NotAuthorizedError, type MusicProvider, type ProviderTrack } from "@/providers/types";

/* ---------------------------------------------------------------- constants */

export type LinkPlatform = "jamendo" | "audius" | "internetarchive";

export const MAX_QUERY_LEN = 100;
export const MAX_LINK_LEN = 2048;
const LINK_RE = /https?:\/\/[^\s<>"']+/i;

/* ------------------------------------------------------------- normaliser */

/** Collapse whitespace, trim, cap length. Safe to call on anything. */
export function normalizeQuery(raw: string, maxLen = MAX_QUERY_LEN): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

/** Loose identity key used to match a provider search result to a known track. */
export function dedupeKey(title: string, artist: string): string {
  return `${title}|${artist}`.toLowerCase().replace(/[^\p{L}\p{N}|]/gu, "");
}

/* ------------------------------------------------------------------ parser */

export interface ParsedInput {
  kind: "link" | "query";
  /** null for any external platform: we still search, never fetch from that platform's media. */
  platform?: LinkPlatform | null;
  host?: string;
  url?: string;
  externalId?: string;
  query?: string;
  reason?: string;
}

/**
 * Parse a free-form message into a structured target.
 * - HTTP(S) URL, any platform → { kind: "link", platform: LinkPlatform | null }
 * - Anything else             → { kind: "query" } (searchable text)
 *
 * "unsupported" platforms are NOT rejected by the parser; the resolver extracts
 * metadata and searches licensed sources. The parser only guarantees: it never
 * fetches, never downloads, and never throws.
 */
export function parseInput(text: string): ParsedInput {
  const raw = text.trim();
  if (!raw) return { kind: "query", query: "" };
  const m = LINK_RE.exec(raw);
  if (!m) return { kind: "query", query: normalizeQuery(raw) };

  const cleaned = m[0].replace(/[)\].,;:>]+$/, "");
  if (cleaned.length > MAX_LINK_LEN) return { kind: "query", query: normalizeQuery(raw), reason: "link_too_long" };

  let u: URL;
  try {
    u = new URL(cleaned);
  } catch {
    return { kind: "query", query: normalizeQuery(raw) }; // unparseable → search fallback
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { kind: "query", query: normalizeQuery(raw) };

  const host = u.hostname.toLowerCase().replace(/^www\./, "");

  if (host === "jamendo.com") {
    const id = u.pathname.match(/track\/(\d{1,20})/i)?.[1] ?? u.pathname.match(/(\d{1,20})/)?.[1];
    return { kind: "link", platform: "jamendo", url: cleaned, host, externalId: id };
  }
  if (host === "audius.co" || host === "audius.fm") {
    const id =
      u.pathname.match(/track\/([^?#/\s]{6,80})/i)?.[1] ?? u.pathname.match(/\/([A-Za-z0-9_-]{6,80})(?:\/|$)/i)?.[1];
    return { kind: "link", platform: "audius", url: cleaned, host, externalId: id };
  }
  if (host === "archive.org" || host === "web.archive.org") {
    if (host === "web.archive.org") {
      // web.archive.org wraps a capture: /web/<timestamp>/<original-url>
      const wrapped = /^\/web\/(\d{4,14})\/?(.+)$/.exec(u.pathname);
      if (wrapped) {
        let innerId = "";
        try {
          const inner = new URL(wrapped[2]);
          const innerHost = inner.hostname.toLowerCase().replace(/^www\./, "");
          if (innerHost === "archive.org") {
            innerId = inner.pathname.startsWith("/details/") ? (inner.pathname.split("/")[2] ?? "") : (inner.pathname.split("/").filter(Boolean)[0] ?? "");
          }
        } catch {
          innerId = "";
        }
        if (!innerId) return { kind: "link", platform: null, url: cleaned, host, reason: "not_supported_platform" };
        let id: string | undefined;
        try {
          id = decodeURIComponent(innerId).slice(0, 200) || undefined;
        } catch {
          id = undefined;
        }
        return { kind: "link", platform: "internetarchive", url: cleaned, host, externalId: id };
      }
      // web.archive.org URL that does not wrap an archive.org capture → treat as external
      return { kind: "link", platform: null, url: cleaned, host, reason: "not_supported_platform" };
    }
    const idRaw = u.pathname.startsWith("/details/") ? (u.pathname.split("/")[2] ?? "") : (u.pathname.split("/").filter(Boolean)[0] ?? "");
    let id: string | undefined;
    try {
      id = decodeURIComponent(idRaw).slice(0, 200) || undefined;
    } catch {
      id = undefined;
    }
    return { kind: "link", platform: "internetarchive", url: cleaned, host, externalId: id };
  }

  // Any other platform: still a link. Metadata extraction + licensed search happens
  // in resolveExternalLink() — we never fetch or download media from the platform.
  return { kind: "link", platform: null, url: cleaned, host };
}

/**
 * Resolve a known-platform link to a track via the authorised provider.
 * Never throws; returns null when the link cannot be resolved.
 */
export async function resolveLinkToTrack(
  input: ParsedInput,
  opts: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<ProviderTrack | null> {
  if (input.kind !== "link" || !input.platform || !input.externalId) return null;
  const adapter = getAdapter(input.platform);
  if (!adapter || !adapter.isConfigured()) return null;
  try {
    return await adapter.getTrack(input.externalId, { signal: opts.signal, timeoutMs: opts.timeoutMs ?? 8000 });
  } catch {
    return null;
  }
}

/* ----------------------------------------------------------- download chain */

export interface AttemptLog {
  provider: string;
  via: "direct" | "fallback";
  ok: boolean;
  reason?: string;
  /** true = retrying later cannot help (license/auth/no-match); false = transient */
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

/**
 * Build the de-duplicated, priority-ordered candidate list for a track.
 *
 * Phase 1 (direct): resolve via the track's own provider — the linked source.
 * Phase 2 (fallback): only when the direct route failed — search other enabled
 * adapters for the same track (best dedupe-key match) and resolve those.
 *
 * Fallback resolution happens ONLY when the direct route failed; the failure
 * itself (stall, block, 403/429, network error) is logged in `attempts`.
 *
 * Never throws; cancellation is reported through `candidates.length === 0`.
 */
export async function buildDownloadCandidates(opts: {
  providerKey: string;
  externalId: string;
  trackMeta?: { title: string; artist?: string | null; album?: string | null };
  signal?: AbortSignal;
  timeoutMs?: number;
  maxFallbacks?: number;
  /** Admin kill switch for the fallback phase (direct route always runs). */
  fallbackEnabled?: boolean;
}): Promise<{ candidates: ResolvedCandidate[]; attempts: AttemptLog[] }> {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const maxFallbacks = opts.maxFallbacks ?? 2;
  const attempts: AttemptLog[] = [];
  const candidates: ResolvedCandidate[] = [];
  const t0 = Date.now();

  // ---- Phase 1: direct route
  const direct = getAdapter(opts.providerKey);
  if (direct && direct.isConfigured()) {
    try {
      const auth = await direct.resolveDownload(opts.externalId, { signal: opts.signal, timeoutMs });
      if (opts.signal?.aborted) return { candidates, attempts: [...attempts, { provider: direct.key, via: "direct", ok: false, reason: "aborted", permanent: false, latencyMs: Date.now() - t0 }] };
      candidates.push({
        adapter: direct,
        remote: { provider: direct.key, externalId: opts.externalId },
        url: auth.url,
        format: auth.format,
        license: auth.license ?? null,
        licenseUrl: auth.licenseUrl ?? null,
        via: "direct",
      });
      attempts.push({ provider: direct.key, via: "direct", ok: true, permanent: false, latencyMs: Date.now() - t0 });
      return { candidates, attempts }; // happy path — no fallbacks needed
    } catch (e) {
      if (opts.signal?.aborted) return { candidates, attempts: [...attempts, { provider: direct.key, via: "direct", ok: false, reason: "aborted", permanent: false, latencyMs: Date.now() - t0 }] };
      attempts.push({ provider: direct.key, via: "direct", ok: false, reason: errMsg(e), permanent: isProtectedPermanent(e), latencyMs: Date.now() - t0 });
    }
  } else {
    // Unknown/misconfigured source: waiting cannot change it.
    attempts.push({ provider: opts.providerKey, via: "direct", ok: false, reason: "direct provider not available", permanent: true, latencyMs: Date.now() - t0 });
  }

  // ---- Phase 2: fallback routes (only when direct failed)
  if (opts.signal?.aborted) return { candidates, attempts };
  if (opts.fallbackEnabled === false) {
    attempts.push({ provider: "fallback", via: "fallback", ok: false, reason: "fallbacks disabled by admin", permanent: true, latencyMs: Date.now() - t0 });
    return { candidates, attempts };
  }
  const meta = opts.trackMeta;
  if (!meta?.title) return { candidates, attempts };

  let fallbackList: { adapter: MusicProvider }[] = [];
  try {
    fallbackList = (await enabledAdapters()).filter((d) => d.adapter.key !== opts.providerKey).slice(0, maxFallbacks);
  } catch {
    return { candidates, attempts }; // DB unavailable — no fallbacks
  }
  if (!fallbackList.length) return { candidates, attempts };

  const searchQuery = normalizeQuery([meta.title, meta.artist].filter(Boolean).join(" "), 80);
  if (searchQuery.length < 2) return { candidates, attempts };
  const target = dedupeKey(meta.title, meta.artist ?? "");

  /** One fallback adapter, with a single bounded retry on transient failure and exponential backoff. */
  async function attemptFallback(adapter: MusicProvider): Promise<{ value: { adapter: MusicProvider; externalId: string; url: string; format?: string; license?: string | null; licenseUrl?: string | null } | null; attempts: AttemptLog[] }> {
    const sub: AttemptLog[] = [];
    if (opts.signal?.aborted) return { value: null, attempts: sub };
    for (let attempt = 0; attempt < 2; attempt++) {
      if (opts.signal?.aborted) return { value: null, attempts: sub };
      try {
        const found = await adapter.search(searchQuery, { limit: 5, timeoutMs: Math.min(timeoutMs, 8000), signal: opts.signal });
        const best = found.find((f) => dedupeKey(f.title, f.artist) === target) ?? found[0];
        if (!best) {
          sub.push({ provider: adapter.key, via: "fallback", ok: false, reason: "no match on fallback source", permanent: false, latencyMs: Date.now() - t0 });
          return { value: null, attempts: sub };
        }
        const auth = await adapter.resolveDownload(best.externalId, { signal: opts.signal, timeoutMs });
        sub.push({ provider: adapter.key, via: "fallback", ok: true, permanent: false, latencyMs: Date.now() - t0 });
        return {
          value: { adapter, externalId: best.externalId, url: auth.url, format: auth.format, license: auth.license ?? best.license ?? null, licenseUrl: auth.licenseUrl ?? best.licenseUrl ?? null },
          attempts: sub,
        };
      } catch (e) {
        const perm = isProtectedPermanent(e);
        sub.push({ provider: adapter.key, via: "fallback", ok: false, reason: errMsg(e), permanent: perm, latencyMs: Date.now() - t0 });
        if (perm) return { value: null, attempts: sub };
        if (attempt === 1) return { value: null, attempts: sub };
        await new Promise<void>((r) => setTimeout(r, 250 * 2 ** attempt + Math.random() * 100));
      }
    }
    return { value: null, attempts: sub };
  }

  const settled = await Promise.allSettled(
    fallbackList.map(async ({ adapter }) => {
      if (opts.signal?.aborted) throw new Error("Aborted");
      return attemptFallback(adapter);
    }),
  );

  for (let i = 0; i < fallbackList.length; i++) {
    const res = settled[i];
    if (res.status === "fulfilled" && res.value) {
      const { value, attempts: subAttempts } = res.value;
      attempts.push(...subAttempts);
      if (value) {
        const already = candidates.some((c) => c.remote.provider === value.adapter.key && c.remote.externalId === value.externalId);
        if (!already) {
          candidates.push({
            adapter: value.adapter,
            remote: { provider: value.adapter.key, externalId: value.externalId },
            url: value.url,
            format: value.format,
            license: value.license,
            licenseUrl: value.licenseUrl,
            via: "fallback",
          });
        }
      }
    } else {
      const reason = res.status === "fulfilled" ? "no match on fallback source" : errMsg((res as PromiseRejectedResult).reason);
      attempts.push({ provider: fallbackList[i].adapter.key, via: "fallback", ok: false, reason, permanent: false, latencyMs: Date.now() - t0 });
    }
  }

  return { candidates, attempts };
}

/* ------------------------------------------------------ external link intake */

/** Extraction of song metadata from an arbitrary external link (YouTube, Spotify, SoundCloud…). */

export interface ExternalLinkMeta {
  title: string;
  artist?: string;
  album?: string;
  source: "music-tag" | "og:title" | "title-tag";
}

const LINK_UA = "TelegramMusicPlatform/1.0 (+open-licensed music search)";
const MAX_HTML_BYTES = 512 * 1024;
const MAX_REDIRECTS = 5;

/** Allowed content types for an HTML metadata fetch. */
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

/** Follows redirects MANUALLY, re-validating every hop against the same SSRF guard. */
async function safeFetchHtml(url: string, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<Response | null> {
  const timeoutMs = opts.timeoutMs ?? 10000;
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
  return null; // too many redirects
}

const TITLE_TAG_RE = /<title[^>]*>([\s\S]*?)<\/title>/i;

/** Find a content attribute for one of several meta keys (attribute-order tolerant). */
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

/** Strip a clearly site-like trailing suffix, e.g. "Song Name | YouTube" → "Song Name". */
function stripSiteSuffixes(raw: string): string {
  const m = /^(.{3,120}?)\s*[|\-—:]\s*([\w .+\-]{2,30})$/.exec(raw);
  if (m && !/^(live|official|feat|mic|live video|original|hd|lyrics|audio)$/i.test(m[2].trim())) {
    return m[1].trim();
  }
  return raw;
}

/**
 * Fetch a page and extract song metadata (title + artist where tagged).
 * All fetch errors / timeouts / wrong content → null (never throws).
 */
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

    const artist = findMeta(html, ["music:artist", "music:creators", "og:music:artist"]);
    const titleRaw = findMeta(html, ["music:title", "og:title"]) ?? TITLE_TAG_RE.exec(html)?.[1];
    if (!titleRaw) return null;

    const title = decodeEntities(titleRaw).replace(/\s+/g, " ").trim();
    const clean = stripSiteSuffixes(title).trim();
    if (clean.length < 2) return null;

    const artistClean = artist ? decodeEntities(artist).replace(/\s+/g, " ").trim() : undefined;
    return {
      title: clean.slice(0, 200),
      artist: artistClean ? artistClean.slice(0, 200) : undefined,
      source: findMeta(html, ["music:artist", "music:creators", "music:title"]) ? "music-tag" : findMeta(html, ["og:title"]) ? "og:title" : "title-tag",
    };
  } catch {
    return null;
  }
}

/**
 * Build the best search query from external metadata: title + artist (+ album if present).
 */
export function buildLinkQuery(meta: ExternalLinkMeta): string {
  const parts = [meta.title, meta.artist, meta.album].filter(Boolean) as string[];
  return normalizeQuery(parts.join(" "), 100);
}

/* --------------------------------------------------- external link resolver */

export interface ExternalLinkOutcome {
  kind: "track" | "search" | "query";
  /** Direct authorised-provider resolution (jamendo/audius/archive.org). */
  track?: ProviderTrack;
  /** Licensed-source search query (built from extracted metadata or the URL itself). */
  query?: string;
  meta?: ExternalLinkMeta | null;
  url?: string;
  host?: string;
  /** true = metadata fetch failed; query was derived from the URL slug. */
  degraded?: boolean;
}

const SLUG_DROP_TOKENS = new Set([
  "watch", "v", "track", "song", "video", "listen", "play", "embed", "share", "music",
  "p", "e", "i", "j", "m", "audio", "clip", "live", "album", "playlist", "artist",
]);

/** Last-resort query from a URL when metadata extraction failed. Pure + never throws. */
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
    return normalizeQuery(tokens.join(" "), 100);
  } catch {
    return "";
  }
}

/**
 * Universal external-link intake (requirement: never refuse a link).
 *
 * 1. Direct authorised-provider resolution (Jamendo/Audius/Internet Archive/Wayback).
 * 2. Metadata extraction from the page (title/artist tags, og:title, <title>),
 *    then the extracted query is searched across enabled licensed sources.
 * 3. Last-resort: URL-slug-derived query.
 *
 * Only HTTPS/HTTP is ever fetched; every hop is SSRF-guarded with size caps.
 * The platform's media is never downloaded.
 */
export async function resolveExternalLink(
  text: string,
  opts: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<ExternalLinkOutcome> {
  const input = parseInput(text);
  if (input.kind !== "link") return { kind: "query", query: normalizeQuery(text) };
  const rawUrl = input.url;

  // 1) Authorised direct resolution (never blocks the fallback path).
  if (input.platform && input.externalId && getAdapter(input.platform)?.isConfigured()) {
    const t = await resolveLinkToTrack(input, { signal: opts.signal, timeoutMs: opts.timeoutMs ?? 8000 });
    if (t) return { kind: "track", track: t, url: rawUrl, host: input.host };
  }

  if (!rawUrl) return { kind: "query", query: normalizeQuery(text) };

  // 2) Metadata-driven search.
  try {
    const meta = await fetchLinkMetadata(rawUrl, { timeoutMs: opts.timeoutMs ?? 10000, signal: opts.signal });
    if (meta) {
      const query = buildLinkQuery(meta);
      if (query.length >= 2) return { kind: "search", query, meta, url: rawUrl, host: input.host };
      if (meta.title.length >= 2) return { kind: "search", query: normalizeQuery(meta.title, 100), meta, url: rawUrl, host: input.host };
    }
  } catch {
    /* metadata fetch failing degrades honestly to the URL-derived query */
  }

  // 3) URL-slug-derived query.
  const derived = queryFromUrl(rawUrl);
  if (derived.length >= 2) {
    return { kind: "search", query: derived, url: rawUrl, host: input.host, degraded: true };
  }

  // 4) Last resort: search the raw text as-is.
  return { kind: "query", query: normalizeQuery(text), url: rawUrl, host: input.host };
}
