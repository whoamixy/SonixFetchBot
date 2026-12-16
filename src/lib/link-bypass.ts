import type { ProviderTrack } from "@/services/tracks";

export type ResolvedLink =
  | { kind: "query"; query: string }
  | { kind: "track"; track: ProviderTrack }
  | { kind: "search"; query: string; meta?: { title: string; artist?: string }; degraded?: boolean };

export function normalizeQuery(input: string): string {
  return input
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

function extractUrl(text: string): URL | null {
  const match = text.match(/https?:\/\/[^\s<>()]+/i);
  if (!match) return null;
  try {
    return new URL(match[0]);
  } catch {
    return null;
  }
}

function humanizeSlug(slug: string): string {
  return slug
    .replace(/[-_+]+/g, " ")
    .replace(/\b(track|song|album|playlist|artist|watch|v|share|intl-[a-z]{2})\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchSpotifyOEmbed(rawUrl: string): Promise<{ title?: string; authorName?: string; thumbnailUrl?: string } | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const endpoint = `https://open.spotify.com/oembed?url=${encodeURIComponent(rawUrl)}`;
    const res = await fetch(endpoint, {
      signal: ctrl.signal,
      headers: { Accept: "application/json", "User-Agent": "SonixFetchBot/1.0" },
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as {
      title?: unknown;
      author_name?: unknown;
      thumbnail_url?: unknown;
    } | null;
    if (!data || typeof data !== "object") return null;
    return {
      title: typeof data.title === "string" ? data.title.trim() : undefined,
      authorName: typeof data.author_name === "string" ? data.author_name.trim() : undefined,
      thumbnailUrl: typeof data.thumbnail_url === "string" ? data.thumbnail_url.trim() : undefined,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function parseMetaTitleArtist(title?: string, authorName?: string): { songTitle: string; artist: string; query: string } {
  const cleanTitle = (title ?? "").trim();
  const cleanAuthor = (authorName ?? "").trim();

  // Spotify oEmbed often returns "<Song> - song and lyrics by <Artist> | Spotify" or "<Artist> - <Song>"
  const stripped = cleanTitle.replace(/\s*\|\s*Spotify$/i, "").trim();
  const byMatch = /^(.+?)\s+song(?:\s+and\s+lyrics)?\s+by\s+(.+)$/i.exec(stripped);
  if (byMatch) {
    const songTitle = byMatch[1].trim();
    const artist = byMatch[2].trim();
    return { songTitle, artist, query: normalizeQuery(`${songTitle} ${artist}`) };
  }

  if (cleanAuthor && cleanTitle && cleanTitle.toLowerCase() !== cleanAuthor.toLowerCase()) {
    return {
      songTitle: stripped,
      artist: cleanAuthor,
      query: normalizeQuery(`${stripped} ${cleanAuthor}`),
    };
  }

  const dashParts = stripped.split(/\s[-–—]\s/).map((s) => s.trim()).filter(Boolean);
  if (dashParts.length >= 2) {
    return {
      songTitle: dashParts[0],
      artist: dashParts[1],
      query: normalizeQuery(`${dashParts[0]} ${dashParts[1]}`),
    };
  }

  return {
    songTitle: stripped || "Audio Track",
    artist: cleanAuthor || "Unknown Artist",
    query: normalizeQuery(stripped || cleanAuthor),
  };
}

/**
 * Resolves an external music URL into a single-track search/delivery target.
 * Intentionally avoids expanding albums so links deliver the requested track directly.
 */
export async function resolveExternalLink(input: string): Promise<ResolvedLink> {
  const url = extractUrl(input);
  if (!url) {
    return { kind: "query", query: normalizeQuery(input) };
  }

  const host = url.hostname.toLowerCase();
  const cleanUrl = url.toString();

  if (host.includes("spotify.com") || host.includes("spotify.link")) {
    const meta = await fetchSpotifyOEmbed(cleanUrl);
    if (meta?.title || meta?.authorName) {
      const parsed = parseMetaTitleArtist(meta.title, meta.authorName);
      return {
        kind: "search",
        query: parsed.query,
        meta: { title: parsed.songTitle, artist: parsed.artist },
      };
    }

    const segments = url.pathname.split("/").filter(Boolean);
    const idIdx = segments.findIndex((s) => s === "track" || s === "episode" || s === "album" || s === "playlist");
    const slugOrId = idIdx >= 0 && segments[idIdx + 1] ? segments[idIdx + 1] : segments[segments.length - 1] ?? "";
    const fallbackQuery = humanizeSlug(slugOrId);
    return {
      kind: "search",
      query: fallbackQuery || "music",
      degraded: true,
    };
  }

  // Generic web / streaming link fallback: extract readable path/query keywords without album expansion
  const pathSlug = humanizeSlug(url.pathname.split("/").filter(Boolean).slice(-2).join(" "));
  const qParam = url.searchParams.get("q") || url.searchParams.get("v") || url.searchParams.get("t") || "";
  const query = normalizeQuery(`${pathSlug} ${qParam}`.trim() || host);
  return {
    kind: "search",
    query,
    degraded: !pathSlug,
  };
}
