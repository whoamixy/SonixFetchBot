/**
 * Server-side file serving for the archival files API.
 *
 * Two layers:
 *  - serveFile(): streaming HTTP file serving with byte-range support.
 *  - serveArchiveFile(): authenticated, traversal-safe serving of an archived track file,
 *    keyed by its content-addressed path ("aa/<sha256>.<ext>").
 *
 * The key format is strict; requests for keys that look wrong, escape the archive root,
 * or reference hidden/unknown tracks are all refused identically (404).
 */
import fs from "node:fs";
import { Readable } from "node:stream";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { tracks } from "@/db/schema";
import { rateLimit, sanitizeFilename, verifyToken } from "@/lib/security";
import { getStorage } from "@/services/storage";

const KEY_RE = /^([a-f0-9]{2})\/([a-f0-9]{64})\.([a-z0-9]{2,5})$/;

/** Serves a local file with HTTP Range support (needed for audio seeking). */
export async function serveFile(req: Request, absPath: string, mime: string, downloadName?: string): Promise<Response> {
  let st: fs.Stats;
  try {
    st = await fs.promises.stat(absPath);
  } catch {
    return Response.json({ error: "File not found" }, { status: 404 });
  }
  const headers: Record<string, string> = {
    "content-type": mime,
    "accept-ranges": "bytes",
    "cache-control": "private, max-age=3600",
    "x-content-type-options": "nosniff",
  };
  if (downloadName) headers["content-disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(sanitizeFilename(downloadName))}`;

  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
  let start = 0;
  let end = st.size - 1;
  let status = 200;
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(Number(range[2]), end);
    } else {
      start = Math.max(0, st.size - Number(range[2]));
    }
    if (start > end || start >= st.size) return new Response(null, { status: 416, headers: { "content-range": `bytes */${st.size}` } });
    status = 206;
    headers["content-range"] = `bytes ${start}-${end}/${st.size}`;
  }
  headers["content-length"] = String(end - start + 1);
  const stream = Readable.toWeb(fs.createReadStream(absPath, { start, end })) as ReadableStream;
  return new Response(stream, { status, headers });
}

/** Authenticate a request against a `mini` bearer token (same shape as the Mini App routes). */
function bearerToken(req: Request): string | null {
  const header = req.headers.get("authorization");
  if (header?.startsWith("Bearer ")) return header.slice(7);
  return new URL(req.url).searchParams.get("token");
}

/**
 * Serve one archived track file. Auth: valid `mini` bearer token + 120 req/min rate limit.
 * The archive is content-addressed, so any visible track referenced by the key is eligible.
 */
export async function serveArchiveFile(req: Request, rawKey: string): Promise<Response> {
  const token = bearerToken(req);
  const payload = verifyToken<{ uid: number; k: string }>(token);
  if (!payload || payload.k !== "mini" || typeof payload.uid !== "number" || !Number.isInteger(payload.uid) || payload.uid <= 0) {
    return Response.json({ error: "Please sign in again" }, { status: 401 });
  }
  if (!rateLimit(`files:${payload.uid}`, 120, 60_000).ok) {
    return Response.json({ error: "Too many requests" }, { status: 429 });
  }

  const m = KEY_RE.exec(rawKey?.trim() ?? "");
  if (!m) return Response.json({ error: "Not found" }, { status: 404 });
  // The key's prefix segment must equal the first 2 chars of the hash (content-addressed invariant).
  if (m[1] !== m[2].slice(0, 2)) return Response.json({ error: "Not found" }, { status: 404 });

  let abs: string;
  try {
    abs = getStorage().absolutePath(rawKey); // throws on escape → 404
  } catch {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  // Only visible, real tracks may be served from the archive.
  const [t] = await db.select().from(tracks).where(and(eq(tracks.filePath, rawKey), eq(tracks.hidden, false))).limit(1);
  if (!t) return Response.json({ error: "Not found" }, { status: 404 });

  let st: fs.Stats;
  try {
    st = await fs.promises.stat(abs);
  } catch {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  if (!st.isFile() || st.size <= 0) return Response.json({ error: "Not found" }, { status: 404 });

  const mimes: Record<string, string> = { mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", flac: "audio/flac", wav: "audio/wav", aac: "audio/aac" };
  const mime = mimes[t.fileFormat ?? ""] ?? mimes[m[3]] ?? "application/octet-stream";
  const name = `${t.artist} - ${t.title}.${t.fileFormat ?? m[3]}`;
  return serveFile(req, abs, mime, name);
}
