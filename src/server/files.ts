import fs from "node:fs";
import { Readable } from "node:stream";
import { sanitizeFilename } from "@/lib/security";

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
