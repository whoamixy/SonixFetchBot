import crypto from "node:crypto";
import { and, eq, lt, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { downloads, settings, users } from "@/db/schema";
import { sendMessage } from "@/bot/telegram";
import { cfg } from "@/lib/config";
import { log } from "@/lib/log";
import { tickBroadcasts } from "@/services/broadcast";
import { ensureSeed } from "@/services/seed";
import { cleanTmp } from "@/services/storage";
import { runArchiveCleanup } from "@/services/cleanup";
import { processJob } from "./processor";

const INSTANCE = crypto.randomBytes(3).toString("hex");
const state = { running: false, active: 0, processed: 0, startedAt: 0 };
let stopping = false;

/**
 * Atomically claims the next runnable job. FOR UPDATE SKIP LOCKED guarantees that several worker
 * instances (or slots) never process the same job twice.
 */
export async function claimJob() {
  const res = await db.execute(sql`
    UPDATE downloads SET status = 'processing', stage = 'starting', attempts = attempts + 1, started_at = now(), heartbeat_at = now()
    WHERE id = (
      SELECT id FROM downloads WHERE status = 'queued' AND run_after <= now()
      ORDER BY priority DESC, id ASC LIMIT 1 FOR UPDATE SKIP LOCKED
    ) RETURNING id`);
  const id = (res.rows[0] as { id: number } | undefined)?.id;
  if (!id) return null;
  const [job] = await db.select().from(downloads).where(eq(downloads.id, id)).limit(1);
  return job ?? null;
}

/** Jobs whose worker died (no heartbeat for 2 min) go back to the queue, or fail after max attempts. */
export async function recoverStaleJobs(): Promise<number> {
  const cutoff = new Date(Date.now() - 120_000);
  const requeued = await db
    .update(downloads)
    .set({ status: "queued", stage: "retrying", runAfter: new Date() })
    .where(and(eq(downloads.status, "processing"), lt(downloads.heartbeatAt, cutoff), lt(downloads.attempts, downloads.maxAttempts)))
    .returning({ id: downloads.id });
  const failed = await db
    .update(downloads)
    .set({ status: "failed", stage: "failed", error: "Worker stopped unexpectedly", completedAt: new Date() })
    .where(and(eq(downloads.status, "processing"), lt(downloads.heartbeatAt, cutoff)))
    .returning({ id: downloads.id });
  if (requeued.length + failed.length) log("warn", "worker", "Recovered stale jobs", { requeued: requeued.length, failed: failed.length });
  return requeued.length + failed.length;
}

async function slot(n: number) {
  while (!stopping) {
    let job = null;
    try {
      job = await claimJob();
    } catch (e) {
      log("error", "worker", "claimJob failed", { error: e instanceof Error ? e.message : String(e) });
    }
    if (!job) {
      await new Promise((r) => setTimeout(r, 1500 + n * 100));
      continue;
    }
    state.active++;
    try {
      await processJob(job);
      state.processed++;
    } catch (e) {
      log("error", "worker", "processJob crashed", { jobId: job.id, error: e instanceof Error ? e.message : String(e) });
    } finally {
      state.active--;
    }
  }
}

/** Downgrade expired premium accounts and (optionally) tell the user. */
export async function expirePremiums(): Promise<number> {
  const expired = await db
    .update(users)
    .set({ plan: "free" })
    .where(and(ne(users.plan, "free"), lt(users.premiumUntil, new Date())))
    .returning({ tg: users.telegramId, guest: users.isGuest });
  for (const u of expired) {
    if (u.guest || !cfg().botToken) continue;
    await sendMessage(u.tg, "⌛ Your Premium membership has expired. Use /premium to renew.").catch(() => undefined);
  }
  return expired.length;
}

async function heartbeat() {
  const value = { instance: INSTANCE, at: new Date().toISOString(), active: state.active, processed: state.processed, concurrency: cfg().workerConcurrency, startedAt: new Date(state.startedAt).toISOString() };
  await db
    .insert(settings)
    .values({ key: `worker.${INSTANCE}`, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } })
    .catch(() => undefined);
}

export function startWorker() {
  const g = globalThis as { __mdWorker?: boolean };
  if (g.__mdWorker || state.running) return;
  g.__mdWorker = true;
  state.running = true;
  state.startedAt = Date.now();
  stopping = false;
  const c = cfg();
  log("info", "worker", "Worker starting", { instance: INSTANCE, concurrency: c.workerConcurrency });

  ensureSeed().catch((e) => log("error", "worker", "Seed failed (is the database migrated?)", { error: e instanceof Error ? e.message : String(e) }));
  for (let i = 0; i < c.workerConcurrency; i++) void slot(i);

  const timers = [
    setInterval(() => void heartbeat(), 10_000),
    setInterval(() => void tickBroadcasts().catch((e) => log("error", "worker", "Broadcast tick failed", { error: String(e) })), 1100),
    setInterval(() => void recoverStaleJobs().catch(() => undefined), 60_000),
    setInterval(() => void expirePremiums().catch(() => undefined), 10 * 60_000),
    setInterval(() => void cleanTmp().catch(() => undefined), 15 * 60_000),
    setInterval(() => void runArchiveCleanup().catch(() => undefined), 60 * 60_000),
  ];
  timers.forEach((t) => t.unref());
  void heartbeat();

  const shutdown = () => {
    // Graceful shutdown: stop claiming, let in-flight jobs finish for a few seconds.
    stopping = true;
    timers.forEach(clearInterval);
    log("info", "worker", "Worker shutting down", { instance: INSTANCE, active: state.active });
    setTimeout(() => process.exit(0), 8000).unref();
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}
