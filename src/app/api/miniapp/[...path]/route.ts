/**
 * Mini App API: one catch-all route dispatching every /api/miniapp/* request
 * to the server-side handler table (auth, quota, ownership, rate limits are
 * enforced inside those handlers — never client-side).
 */
import { dispatch } from "@/lib/api";
import { log } from "@/lib/log";
import { ensureSeed } from "@/services/seed";
import { miniRoutes, authenticateMini } from "@/server/miniapp-routes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ path: string[] }> };

const MAX_SEGMENTS = 12;

async function handle(req: Request, ctx: Ctx) {
  const { path } = await ctx.params;
  if (!Array.isArray(path) || path.length === 0 || path.length > MAX_SEGMENTS || path.some((s) => !s)) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  await ensureSeed().catch(() => undefined);
  return dispatch(
    miniRoutes,
    req,
    path,
    authenticateMini,
    (e) => log("error", "app", "API handler failed", { error: e instanceof Error ? e.message : String(e) }),
  );
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
