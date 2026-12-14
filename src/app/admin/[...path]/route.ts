export const dynamic = "force-dynamic";

/** The admin dashboard is a single-page app at /admin; send unknown sub-paths there. */
export function GET(req: Request) {
  return Response.redirect(new URL("/admin", req.url), 307);
}
