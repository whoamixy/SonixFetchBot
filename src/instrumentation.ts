/**
 * Runs once when the Next.js server boots. Starts the in-process background worker
 * (download queue, broadcasts, cleanup) and (best-effort) the Telegram webhook.
 *
 * Policy: boot must never fail on a transient network/DB error — each phase is
 * wrapped and logged, never re-thrown.
 */
import { log } from "@/lib/log";

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  // Webhook registration: best-effort, never fatal.
  try {
    const m = await import("./bot/webhook");
    await m.ensureWebhook();
  } catch (e) {
    log("error", "bot", "Webhook registration failed during boot", { error: e instanceof Error ? e.message : String(e) });
  }

  if (process.env.WORKER_ENABLED === "false") return;

  // Background worker: start without blocking boot; any failure is logged and retried by the OS layer.
  try {
    const { startWorker } = await import("./worker/queue");
    startWorker();
  } catch (e) {
    log("error", "worker", "Worker failed to start during boot", { error: e instanceof Error ? e.message : String(e) });
  }
}
