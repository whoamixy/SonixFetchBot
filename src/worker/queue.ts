/**
 * In-process background worker: atomic job claiming, heartbeats, stale-job
 * recovery, premium expiry, broadcasts, tmp/archive cleanup, and a graceful,
 * bounded drain shutdown.
 *
 * Job claiming is atomic across instances: the UPDATE ... WHERE id = (SELECT ...
 * FOR UPDATE SKIP LOCKED) guarantees no two workers process the same job.
 */
import crypto from "node:crypto";
import { and, eq, inArray, lt, ne, sql } from "drizzle-orm";
import { db, closeDb } from "@/db";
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

const state = {
  running: false,
  active: 0,
  processed: 0,
  startedAt: 0,
  stopRequested: false,
};

/** Jobs currently handled by this process (for graceful shutdown). */
const activeJobIds = new Set<number>();

/** Atomically claims the next runnable job. FOR UPDATE SKIP LOCKED guarantees that several worker
 * instances (or slots) never process the same job twice. */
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
  while (!state.stopRequested) {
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
    activeJobIds.add(job.id);
    try {
      await processJob(job);
      state.processed++;
    } catch (e) {
      log("error", "worker", "processJob crashed", { jobId: job.id, error: e instanceof Error ? e.message : String(e) });
    } finally {
      state.active--;
      activeJobIds.delete(job.id);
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
    await sendMessage(u.tg, "Your Premium membership has expired. Use /premium to renew.").catch(() => undefined);
  }
  return expired.length;
}

async function heartbeat() {
  // Best-effort heartbeat: never rejects into the timer — an absent/unreachable DB must not
  // become an unhandled rejection that takes the process down.
  try {
    const value = { instance: INSTANCE, at: new Date().toISOString(), active: state.active, processed: state.processed, concurrency: cfg().workerConcurrency, startedAt: new Date(state.startedAt).toISOString() };
    await db
      .insert(settings)
      .values({ key: `worker.${INSTANCE}`, value })
      .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } })
      .catch(() => undefined);
  } catch {
    /* swallow: silent heartbeat degradation */
  }
}

/** Bounded wait: resolves when the active job count reaches 0 (or maxWaitMs elapses). */
function waitForDrain(maxWaitMs: number): Promise<void> {
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      if (state.active === 0 || Date.now() - started >= maxWaitMs) return resolve();
      setTimeout(tick, 150);
    };
    tick();
  });
}

export function startWorker() {
  const g = globalThis as { __mdWorker?: boolean };
  if (g.__mdWorker || state.running) return;
  g.__mdWorker = true;
  state.running = true;
  state.startedAt = Date.now();
  state.stopRequested = false;
  const c = cfg();
  log("info", "worker", "Worker starting", { instance: INSTANCE, concurrency: c.workerConcurrency });

  ensureSeed().catch((e) => log("error", "worker", "Seed failed (is the database migrated?)", { error: e instanceof Error ? e.message : String(e) }));
  for (let i = 0; i < c.workerConcurrency; i++) void slot(i);

  let timers: NodeJS.Timeout[] = [
    setInterval(() => void heartbeat(), 10_000),
    setInterval(() => void tickBroadcasts().catch((e) => log("error", "worker", "Broadcast tick failed", { error: String(e) })), 1100),
    setInterval(() => void recoverStaleJobs().catch(() => undefined), 60_000),
    setInterval(() => void expirePremiums().catch(() => undefined), 10 * 60_000),
    setInterval(() => void cleanTmp().catch(() => undefined), 15 * 60_000),
    setInterval(() => void runArchiveCleanup().catch(() => undefined), 60 * 60_000),
  ];
  timers.forEach((t) => t.unref());
  void heartbeat();

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    state.stopRequested = true;
    timers.forEach(clearInterval);
    timers = [];
    log("info", "worker", "Worker shutting down", { instance: INSTANCE, active: state.active });

    // Hard ceiling: even if the drain or pool close hangs, the process must exit.
    const watchdog = setTimeout(() => process.exit(0), 15_000);
    watchdog.unref?.();

    // Stop claiming; let in-flight jobs finish (bounded). Cancel remaining work and close handles.
    void (async () => {
      try {
        if (activeJobIds.size) {
          // Mark this instance's in-flight jobs cancelled so their monitors abort,
          // then their temp files are cleaned up by the job itself.
          await db
            .update(downloads)
            .set({ status: "cancelled", stage: "cancelled", completedAt: new Date() })
            .where(and(inArray(downloads.id, [...activeJobIds]), eq(downloads.status, "processing")))
            .catch(() => undefined);
        }
        await waitForDrain(8_000);
        await closeDb();
      } finally {
        clearTimeout(watchdog);
        process.exit(0);
      }
    })();
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}
