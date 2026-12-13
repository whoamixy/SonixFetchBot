import { dispatch } from "@/lib/api";
import { log } from "@/lib/log";
import { authenticateMini, miniRoutes } from "@/server/miniapp-routes";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ path: string[] }> };

async function handle(req: Request, { params }: Ctx) {
  const { path } = await params;
  return dispatch(miniRoutes, req, path, authenticateMini, (e) => log("error", "app", "Unhandled API error", { error: e instanceof Error ? e.message : String(e) }));
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
