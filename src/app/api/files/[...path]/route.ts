/**
 * Authenticated, path-traversal-safe streaming of archived track files.
 *
 * Route: GET /api/files/<aa>/<sha256>.<ext>
 * Bearer-token auth is enforced inside serveArchiveFile (401/429/404 handling there).
 */
import { serveArchiveFile } from "@/server/files";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ path: string[] }> };

async function handle(req: Request, ctx: Ctx) {
  const { path } = await ctx.params;
  if (!path || !path.length || !Array.isArray(path)) return Response.json({ error: "Not found" }, { status: 404 });
  // Keys are always exactly two path segments (prefix/hash.ext). Everything else → 404.
  if (path.length !== 2 || path.some((s) => !s || s.includes("/") || s.includes("\\"))) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  return serveArchiveFile(req, path.join("/"));
}

export const GET = handle;
