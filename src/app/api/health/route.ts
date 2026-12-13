import { sql } from "drizzle-orm";
import { db } from "@/db";
import { configStatus } from "@/lib/config";

export const dynamic = "force-dynamic";

/** Liveness + readiness. Returns no secrets. Used by Railway health checks. */
export async function GET() {
  const t0 = Date.now();
  try {
    await db.execute(sql`select 1`);
    const c = configStatus();
    return Response.json({ ok: true, db: { ok: true, latencyMs: Date.now() - t0 }, bot: { configured: c.telegramBotToken, webhookSecret: c.telegramWebhookSecret }, worker: c.workerEnabled, time: new Date().toISOString() });
  } catch {
    return Response.json({ ok: false, db: { ok: false } }, { status: 500 });
  }
}
