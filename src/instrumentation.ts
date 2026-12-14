/** Runs once when the Next.js server boots. Starts the in-process background worker (download queue, broadcasts, cleanup). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  void import("./bot/webhook").then((m) => m.ensureWebhook());
  if (process.env.WORKER_ENABLED === "false") return;
  const { startWorker } = await import("./worker/queue");
  startWorker();
}
