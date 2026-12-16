import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { downloads, tracks, type Download, type Track, type User } from "@/db/schema";
import { log } from "@/lib/log";
import { checkDownloadAllowed, QUALITY_CHOICES, type QualityChoice } from "@/lib/quality";
import { getSetting } from "@/lib/settings";
import { deleteStoredObject } from "@/services/storage";
import { activeJobs, dailyLimitFor, downloadsToday, getUserPlan } from "@/services/users";

export type EnqueueResult =
  | { ok: true; job: Download; position: number; existing?: boolean }
  | { ok: false; code: string; message: string };

export async function enqueueDownload(opts: {
  user: User;
  track: Track;
  quality?: string | null;
  source?: "bot" | "link" | "miniapp";
  chatId?: number | null;
  statusMessageId?: number | null;
}): Promise<EnqueueResult> {
  const features = await getSetting("app.features").catch(() => ({
    allowWebGuest: true,
    maintenance: false,
    resultLimit: 15,
    downloadsEnabled: true,
    fallbackEnabled: true,
  }));

  if (features.downloadsEnabled === false) {
    return { ok: false, code: "disabled", message: "Downloads are temporarily paused by the administrator." };
  }

  const quality: QualityChoice =
    opts.quality && QUALITY_CHOICES.includes(opts.quality as QualityChoice)
      ? (opts.quality as QualityChoice)
      : QUALITY_CHOICES.includes(opts.user.quality as QualityChoice)
        ? (opts.user.quality as QualityChoice)
        : "original";

  const [plan, usedToday, activeCount, existingRows] = await Promise.all([
    getUserPlan(opts.user),
    downloadsToday(opts.user.id),
    activeJobs(opts.user.id),
    db
      .select()
      .from(downloads)
      .where(
        and(
          eq(downloads.userId, opts.user.id),
          eq(downloads.trackId, opts.track.id),
          eq(downloads.quality, quality),
          inArray(downloads.status, ["queued", "processing"]),
        ),
      )
      .limit(1),
  ]);

  const existing = existingRows[0];
  if (existing) {
    const [{ ahead }] = (await db
      .select({ ahead: sql<number>`count(*)::int` })
      .from(downloads)
      .where(and(inArray(downloads.status, ["queued", "processing"]), sql`${downloads.id} < ${existing.id}`))) ?? [{ ahead: 0 }];
    return { ok: true, job: existing, position: Math.max(1, ahead + 1), existing: true };
  }

  const allowed = checkDownloadAllowed({
    userStatus: opts.user.status,
    dailyLimit: dailyLimitFor(opts.user, plan),
    usedToday,
    activeJobs: activeCount,
    concurrentLimit: Math.max(1, plan.concurrentDownloads ?? 1),
    trackDownloadable: Boolean(opts.track.downloadable && !opts.track.hidden),
  });

  if (!allowed.ok) {
    return { ok: false, code: allowed.code, message: allowed.message };
  }

  const [job] = await db
    .insert(downloads)
    .values({
      userId: opts.user.id,
      trackId: opts.track.id,
      quality,
      status: "queued",
      progress: 0,
      source: opts.source ?? "bot",
      chatId: opts.chatId ?? null,
      statusMessageId: opts.statusMessageId ?? null,
    })
    .returning();

  const [{ ahead }] = (await db
    .select({ ahead: sql<number>`count(*)::int` })
    .from(downloads)
    .where(and(inArray(downloads.status, ["queued", "processing"]), sql`${downloads.id} < ${job.id}`))) ?? [{ ahead: 0 }];

  log("info", "download", "Enqueued download job", {
    jobId: job.id,
    userId: opts.user.id,
    trackId: opts.track.id,
    quality,
    source: opts.source ?? "bot",
  });

  return { ok: true, job, position: Math.max(1, ahead + 1) };
}

export async function cancelDownload(jobId: number, userId: number): Promise<Download | null> {
  if (!Number.isInteger(jobId) || jobId <= 0) return null;
  const [updated] = await db
    .update(downloads)
    .set({ status: "cancelled", finishedAt: new Date() })
    .where(and(eq(downloads.id, jobId), eq(downloads.userId, userId), inArray(downloads.status, ["queued", "processing"])))
    .returning();

  if (updated?.storageKey) {
    await deleteStoredObject(updated.storageKey).catch(() => undefined);
  }
  return updated ?? null;
}

export async function cancelUserJobs(userId: number): Promise<Download[]> {
  const cancelled = await db
    .update(downloads)
    .set({ status: "cancelled", finishedAt: new Date() })
    .where(and(eq(downloads.userId, userId), inArray(downloads.status, ["queued", "processing"])))
    .returning();

  for (const job of cancelled) {
    if (job.storageKey) {
      await deleteStoredObject(job.storageKey).catch(() => undefined);
    }
  }
  return cancelled;
}

export async function userHistory(
  userId: number,
  limit = 40,
): Promise<{ job: Download; track: Track }[]> {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const rows = await db
    .select({ job: downloads, track: tracks })
    .from(downloads)
    .innerJoin(tracks, eq(tracks.id, downloads.trackId))
    .where(eq(downloads.userId, userId))
    .orderBy(desc(downloads.createdAt), desc(downloads.id))
    .limit(safeLimit);
  return rows;
}
