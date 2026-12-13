import { dispatch } from "@/lib/api";
import { log } from "@/lib/log";
import { authenticateAdmin, adminRoutes } from "@/server/admin-routes";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ path: string[] }> };

async function handle(req: Request, { params }: Ctx) {
  const { path } = await params;
  return dispatch(adminRoutes, req, path, authenticateAdmin, (e) => log("error", "admin", "Unhandled API error", { error: e instanceof Error ? e.message : String(e) }));
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
