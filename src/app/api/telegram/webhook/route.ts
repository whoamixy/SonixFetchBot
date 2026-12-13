import { handleUpdate, type TgUpdate } from "@/bot/handlers";
import { cfg } from "@/lib/config";
import { log } from "@/lib/log";
import { safeEqual } from "@/lib/security";
import { ensureSeed } from "@/services/seed";

export const dynamic = "force-dynamic";

/** Telegram webhook. Rejects anything without the configured secret token header. */
export async function POST(req: Request) {
  const c = cfg();
  if (!c.webhookSecret || !c.botToken) return Response.json({ error: "Webhook not configured" }, { status: 503 });
  const given = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!safeEqual(given, c.webhookSecret)) {
    log("warn", "security", "Webhook call with invalid secret");
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > 1_000_000) return Response.json({ error: "Too large" }, { status: 413 });
  let update: TgUpdate;
  try {
    update = (await req.json()) as TgUpdate;
  } catch {
    return Response.json({ error: "Bad request" }, { status: 400 });
  }
  if (typeof update?.update_id !== "number") return Response.json({ error: "Bad request" }, { status: 400 });
  await ensureSeed().catch(() => undefined);
  await handleUpdate(update); // never throws; always ack so Telegram does not retry-storm
  return Response.json({ ok: true });
}
