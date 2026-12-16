import { and, count, desc, eq, gt, inArray, lt, or } from "drizzle-orm";
import { db } from "@/db";
import { downloads, type Download, type Track, type User } from "@/db/schema";
import { checkDownloadAllowed, QUALITY_CHOICES } from "@/lib/quality";
import { getSetting } from "@/lib/settings";
import { activeJobs, dailyLimitFor, downloadsToday, getUserPlan } from "./users";

export type EnqueueResult = { ok: true; job: Download; position: number; existing: boolean } | { ok: false; code: string; message: string };

/**
 * Validates availability, permissions, limits and subscription status, then queues a job.
 * Re-requesting a track that is already queued/processing returns the existing job (idempotent).
 */
export async function enqueueDownload(input: {
  user: User;
  track: Track;
  quality?: string;
  source: "bot" | "miniapp";
  chatId?: number | null;
  statusMessageId?: number | null;
}): Promise<EnqueueResult> {
  const { user, track } = input;
  const plan = await getUserPlan(user);

  // Global kill switch (admin): when downloads are disabled, nothing queues.
  const features = await getSetting("app.features");
  if (!features.downloadsEnabled) return { ok: false, code: "downloads_disabled", message: "Downloads are currently disabled. Please try again later." };

  const [existing] = await db
    .select()
    .from(downloads)
    .where(and(eq(downloads.userId, user.id), eq(downloads.trackId, track.id), inArray(downloads.status, ["queued", "processing"])))
    .limit(1);
  if (existing) return { ok: true, job: existing, position: await queuePosition(existing), existing: true };

  const verdict = checkDownloadAllowed({
    userStatus: user.status,
    dailyLimit: dailyLimitFor(user, plan),
    usedToday: await downloadsToday(user.id),
    activeJobs: await activeJobs(user.id),
    concurrentLimit: plan.concurrentJobs,
    trackDownloadable: track.downloadable && !track.hidden,
  });
  if (!verdict.ok) return verdict;

  const quality = QUALITY_CHOICES.includes((input.quality ?? user.quality) as never) ? (input.quality ?? user.quality) : "original";
  const [job] = await db
    .insert(downloads)
    .values({
      userId: user.id,
      trackId: track.id,
      quality,
      source: input.source,
      chatId: input.chatId ?? null,
      statusMessageId: input.statusMessageId ?? null,
      priority: plan.priority,
    })
    .returning();
  return { ok: true, job, position: await queuePosition(job), existing: false };
}

export async function queuePosition(job: Download): Promise<number> {
  if (job.status !== "queued") return 0;
  const [r] = await db
    .select({ n: count() })
    .from(downloads)
    .where(and(eq(downloads.status, "queued"), or(gt(downloads.priority, job.priority), and(eq(downloads.priority, job.priority), lt(downloads.id, job.id)))));
  return (r?.n ?? 0) + 1;
}

/** Cancel a queued or running job. Running jobs notice within ~1.5s and abort their network request. */
export async function cancelDownload(jobId: number, userId?: number): Promise<Download | null> {
  const where = and(eq(downloads.id, jobId), inArray(downloads.status, ["queued", "processing"]), userId ? eq(downloads.userId, userId) : undefined);
  const [row] = await db.update(downloads).set({ status: "cancelled", stage: "cancelled", completedAt: new Date(), error: null }).where(where).returning();
  return row ?? null;
}

export async function cancelUserJobs(userId: number): Promise<Download[]> {
  return db
    .update(downloads)
    .set({ status: "cancelled", stage: "cancelled", completedAt: new Date() })
    .where(and(eq(downloads.userId, userId), inArray(downloads.status, ["queued", "processing"])))
    .returning();
}

export async function getJob(id: number): Promise<Download | null> {
  const [r] = await db.select().from(downloads).where(eq(downloads.id, id)).limit(1);
  return r ?? null;
}

export async function userHistory(userId: number, limit = 30) {
  const { tracks } = await import("@/db/schema");
  return db
    .select({ job: downloads, track: tracks })
    .from(downloads)
    .innerJoin(tracks, eq(tracks.id, downloads.trackId))
    .where(eq(downloads.userId, userId))
    .orderBy(desc(downloads.createdAt))
    .limit(limit);
}
