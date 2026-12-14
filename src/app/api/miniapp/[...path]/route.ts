import { dispatch } from "@/lib/api";
import { log } from "@/lib/log";
import { ensureSeed } from "@/services/seed";
import { miniRoutes, authenticateMini } from "@/server/miniapp-routes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ path: string[] }> };

async function handle(req: Request, ctx: Ctx) {
  const { path } = await ctx.params;
  await ensureSeed().catch(() => undefined);
  return dispatch(miniRoutes, req, path ?? [], authenticateMini, (e) => log("error", "app", "API handler failed", { error: e instanceof Error ? e.message : String(e) }));
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
