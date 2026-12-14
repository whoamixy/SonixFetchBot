import fs from "node:fs/promises";
import path from "node:path";

export const dynamic = "force-dynamic";

/**
 * Serves the Main App design (self-contained HTML) for the Telegram WebApp / Mini App experience.
 * The HTML wires itself to the backend via /api/miniapp/* (see public/main-app/controller.js).
 */
export async function GET() {
  try {
    const file = await fs.readFile(path.join(process.cwd(), "public", "main-app", "index.html"), "utf8");
    return new Response(file, {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    return new Response("Main App is unavailable", { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
}
