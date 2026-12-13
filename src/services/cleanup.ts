import fs from "node:fs";
import { and, asc, eq, isNotNull, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { tracks } from "@/db/schema";
import { cfg } from "@/lib/config";
import { log } from "@/lib/log";
import { getStorage } from "./storage";

/** Remove the file of an archive entry unless another entry (duplicate) still references it. */
export async function releaseFile(trackId: number): Promise<boolean> {
  const [t] = await db.select().from(tracks).where(eq(tracks.id, trackId)).limit(1);
  if (!t?.filePath) return false;
  const [{ n }] = (await db.execute(sql`select count(*)::int as n from tracks where file_path = ${t.filePath} and id <> ${t.id}`)).rows as { n: number }[];
  if (n === 0) await getStorage().remove(t.filePath);
  await db
    .update(tracks)
    .set({ filePath: null, fileHash: null, fileSize: null, fileFormat: null, fileBitrate: null, telegramFileId: null, archivedAt: null, updatedAt: new Date() })
    .where(eq(tracks.id, t.id));
  return n === 0;
}

/**
 * Automatic cleanup policy: (1) drop files not accessed for ARCHIVE_RETENTION_DAYS,
 * (2) if ARCHIVE_MAX_GB is set, evict least-recently-used files until under the cap.
 * Track metadata is kept; the file is re-fetched on the next authorised download.
 */
export async function runArchiveCleanup(): Promise<{ removed: number }> {
  const c = cfg();
  let removed = 0;
  if (c.archiveRetentionDays > 0) {
    const cutoff = new Date(Date.now() - c.archiveRetentionDays * 86400_000);
    const old = await db
      .select({ id: tracks.id })
      .from(tracks)
      .where(and(isNotNull(tracks.filePath), lt(sql`coalesce(${tracks.lastAccessedAt}, ${tracks.archivedAt})`, cutoff)));
    for (const o of old) if (await releaseFile(o.id)) removed++;
  }
  if (c.archiveMaxGb > 0) {
    const cap = c.archiveMaxGb * 1024 ** 3;
    const [{ total }] = (await db.execute(sql`select coalesce(sum(file_size),0)::bigint as total from tracks where file_path is not null`)).rows as { total: string }[];
    let size = Number(total);
    if (size > cap) {
      const lru = await db
        .select({ id: tracks.id, size: tracks.fileSize })
        .from(tracks)
        .where(isNotNull(tracks.filePath))
        .orderBy(asc(sql`coalesce(${tracks.lastAccessedAt}, ${tracks.archivedAt})`));
      for (const t of lru) {
        if (size <= cap) break;
        if (await releaseFile(t.id)) removed++;
        size -= t.size ?? 0;
      }
    }
  }
  if (removed) log("info", "worker", "Archive cleanup removed files", { removed });
  return { removed };
}

export async function storageUsage(): Promise<{ files: number; bytes: number; diskFreeBytes: number | null }> {
  const [r] = (await db.execute(sql`select count(*)::int as files, coalesce(sum(file_size),0)::bigint as bytes from tracks where file_path is not null`)).rows as { files: number; bytes: string }[];
  let free: number | null = null;
  try {
    await fs.promises.mkdir(cfg().storageDir, { recursive: true });
    const s = await fs.promises.statfs(cfg().storageDir);
    free = s.bavail * s.bsize;
  } catch {
    /* unsupported */
  }
  return { files: r.files, bytes: Number(r.bytes), diskFreeBytes: free };
}
