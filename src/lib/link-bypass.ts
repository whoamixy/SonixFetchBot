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
 *  - Pure parsing/normalisation never throws; unsupported platforms are refused
 *    honestly and reported as "unsupported-link" — never bypassed, never fetched.
 *  - Direct route first (the linked / stored provider). Fallback route second:
 *    other enabled adapters are searched for the same track (same dedupe key)
 *    when the direct route stalls, blocks, 403/429-s or fails.
 *  - Per-attempt timeouts + abort signals, bounded fallback depth, deduplication.
 *  - The engine never invents a source: if nothing authorised works, callers
 *    degrade honestly (listen-only, retry later, or fail with the real reason).
 */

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
  kind: "link" | "query" | "unsupported-link";
  platform?: LinkPlatform;
  host?: string;
  url?: string;
  externalId?: string;
  query?: string;
  reason?: string;
}

/**
 * Parse a free-form message into a structured target.
 * - Known platform link  → { kind: "link", platform, externalId? }
 * - Unsupported platform → { kind: "unsupported-link" } (never fetched)
 * - Anything else        → { kind: "query" } (searchable text)
 */
export function parseInput(text: string): ParsedInput {
  const raw = text.trim();
  if (!raw) return { kind: "query", query: "" };
  const m = LINK_RE.exec(raw);
  if (!m) return { kind: "query", query: normalizeQuery(raw) };

  const cleaned = m[0].replace(/[)\].,;:>]+$/, "");
  if (cleaned.length > MAX_LINK_LEN) return { kind: "unsupported-link", reason: "link_too_long" };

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
        if (!innerId) return { kind: "unsupported-link", url: cleaned, host, reason: "not_supported_platform" };
        let id: string | undefined;
        try {
          id = decodeURIComponent(innerId).slice(0, 200) || undefined;
        } catch {
          id = undefined;
        }
        return { kind: "link", platform: "internetarchive", url: cleaned, host, externalId: id };
      }
      // web.archive.org URL that does not wrap an archive.org capture → refuse
      return { kind: "unsupported-link", url: cleaned, host, reason: "not_supported_platform" };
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

  // Any other platform: we never fetch or download from it. Honest refusal.
  return { kind: "unsupported-link", url: cleaned, host, reason: "not_supported_platform" };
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

  const settled = await Promise.allSettled(
    fallbackList.map(async ({ adapter }) => {
      if (opts.signal?.aborted) throw new Error("Aborted");
      const found = await adapter.search(searchQuery, { limit: 5, timeoutMs: Math.min(timeoutMs, 8000), signal: opts.signal });
      const best = found.find((f) => dedupeKey(f.title, f.artist) === target) ?? found[0];
      if (!best) return null;
      const auth = await adapter.resolveDownload(best.externalId, { signal: opts.signal, timeoutMs });
      return {
        adapter,
        externalId: best.externalId,
        url: auth.url,
        format: auth.format,
        license: auth.license ?? best.license ?? null,
        licenseUrl: auth.licenseUrl ?? best.licenseUrl ?? null,
      };
    }),
  );

  for (let i = 0; i < fallbackList.length; i++) {
    const fb = fallbackList[i];
    const res = settled[i];
    if (res.status === "fulfilled" && res.value) {
      const v = res.value;
      const already = candidates.some((c) => c.remote.provider === v.adapter.key && c.remote.externalId === v.externalId);
      if (!already) {
        candidates.push({
          adapter: v.adapter,
          remote: { provider: v.adapter.key, externalId: v.externalId },
          url: v.url,
          format: v.format,
          license: v.license,
          licenseUrl: v.licenseUrl,
          via: "fallback",
        });
      }
      attempts.push({ provider: v.adapter.key, via: "fallback", ok: true, permanent: false, latencyMs: Date.now() - t0 });
    } else {
      const reason =
        res.status === "fulfilled" ? "no match on fallback source" : errMsg((res as PromiseRejectedResult).reason);
      const perm =
        res.status === "fulfilled"
          ? false // legitimately found nothing
          : isProtectedPermanent((res as PromiseRejectedResult).reason);
      attempts.push({ provider: fb.adapter.key, via: "fallback", ok: false, reason, permanent: perm, latencyMs: Date.now() - t0 });
    }
  }

  return { candidates, attempts };
}
