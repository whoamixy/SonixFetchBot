import fs from "node:fs";
import crypto from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { downloads, tracks, users, type Download, type Track, type User } from "@/db/schema";
import { editMessage, isNotModified, sendMessage, tg } from "@/bot/telegram";
import { cfg } from "@/lib/config";
import { log } from "@/lib/log";
import { progressBar, type QualityChoice } from "@/lib/quality";
import { escHtml, safeUrl } from "@/lib/security";
import { prepareAudioFile } from "@/services/audio";
import { putStoredObject } from "@/services/storage";
import { getUserPlan } from "@/services/users";

const activeControllers = new Map<number, AbortController>();

function resolveAudioSourceUrl(t: Track): string | null {
  for (const candidate of [t.downloadUrl, t.streamUrl]) {
    if (!candidate) continue;
    const u = safeUrl(candidate);
    if (u) return u;
  }
  return null;
}

async function updateJobStatus(job: Download, text: string, kb?: Parameters<typeof editMessage>[3]) {
  if (!job.chatId || !job.statusMessageId) return;
  try {
    await editMessage(job.chatId, job.statusMessageId, text, kb);
  } catch (e) {
    if (!isNotModified(e)) {
      log("debug", "worker", "Failed to edit download status message", {
        jobId: job.id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
}

async function sendAudioToChat(opts: {
  chatId: number;
  filePath: string;
  fileName: string;
  mimeType: string;
  track: Track;
  qualityLabel: string;
}): Promise<void> {
  const { chatId, filePath, fileName, mimeType, track, qualityLabel } = opts;
  const caption = [
    `🎵 <b>${escHtml(track.title)}</b>`,
    `<i>${escHtml(track.artist)}</i>`,
    track.album ? `💿 ${escHtml(track.album)}` : null,
    `🎧 ${escHtml(qualityLabel)} · 📀 ${escHtml(track.provider)}`,
    track.license ? `📄 ${escHtml(track.license)}` : null,
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 1020);

  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("parse_mode", "HTML");
  form.append("caption", caption);
  form.append("title", track.title.slice(0, 64));
  form.append("performer", track.artist.slice(0, 64));
  if (track.durationSec && track.durationSec > 0) {
    form.append("duration", String(Math.round(track.durationSec)));
  }

  const buf = await fs.promises.readFile(filePath);
  const blob = new Blob([buf], { type: mimeType });
  form.append("audio", blob, fileName);

  const art = safeUrl(track.artworkUrl);
  if (art) {
    try {
      const thumbRes = await fetch(art, { signal: AbortSignal.timeout(8_000) });
      if (thumbRes.ok) {
        const thumbBuf = Buffer.from(await thumbRes.arrayBuffer());
        if (thumbBuf.length > 0 && thumbBuf.length <= 200 * 1024) {
          form.append("thumbnail", new Blob([thumbBuf], { type: "image/jpeg" }), "thumb.jpg");
        }
      }
    } catch {
      // ignore thumbnail fetch failure
    }
  }

  const token = cfg().botToken;
  if (!token) throw new Error("BOT_TOKEN is not configured");
  const apiUrl = `https://api.telegram.org/bot${token}/sendAudio`;
  const res = await fetch(apiUrl, { method: "POST", body: form, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Telegram sendAudio failed (${res.status}): ${errText.slice(0, 300)}`);
  }
}

export async function processDownloadJob(jobId: number): Promise<void> {
  const [row] = await db
    .select({ job: downloads, track: tracks, user: users })
    .from(downloads)
    .innerJoin(tracks, eq(tracks.id, downloads.trackId))
    .innerJoin(users, eq(users.id, downloads.userId))
    .where(eq(downloads.id, jobId))
    .limit(1);

  if (!row) return;
  const { job, track, user }: { job: Download; track: Track; user: User } = row;
  if (job.status === "cancelled" || job.status === "done") return;

  const ctrl = new AbortController();
  activeControllers.set(job.id, ctrl);

  try {
    await db
      .update(downloads)
      .set({ status: "processing", startedAt: new Date(), progress: 10, error: null })
      .where(and(eq(downloads.id, job.id), eq(downloads.status, "queued")));

    await updateJobStatus(
      job,
      `⚙️ <b>Processing</b>\n<b>${escHtml(track.title)}</b> — ${escHtml(track.artist)}\n${progressBar(15)}`,
      [[{ text: "Cancel", callback_data: `v1:cx:${job.id}` }]],
    );

    const sourceUrl = resolveAudioSourceUrl(track);
    if (!sourceUrl) {
      throw new Error("No direct downloadable audio stream available for this track");
    }

    const plan = await getUserPlan(user);
    const maxBytes = plan.maxFileMb && plan.maxFileMb > 0 ? plan.maxFileMb * 1024 * 1024 : undefined;
    const requestedQuality = (["original", "320", "192", "128"].includes(job.quality)
      ? job.quality
      : "original") as QualityChoice;

    await db.update(downloads).set({ progress: 35 }).where(eq(downloads.id, job.id));
    await updateJobStatus(
      job,
      `⚙️ <b>Downloading &amp; preparing audio</b>\n<b>${escHtml(track.title)}</b> — ${escHtml(track.artist)}\n${progressBar(40)}`,
      [[{ text: "Cancel", callback_data: `v1:cx:${job.id}` }]],
    );

    const prepared = await prepareAudioFile({
      sourceUrl,
      title: track.title,
      artist: track.artist,
      requestedQuality,
      planMaxBitrate: plan.maxBitrate,
      sourceBitrateKbps: track.fileBitrate,
      maxBytes,
      signal: ctrl.signal,
    });

    try {
      // Check if cancelled during preparation
      const [latest] = await db.select({ status: downloads.status }).from(downloads).where(eq(downloads.id, job.id)).limit(1);
      if (!latest || latest.status === "cancelled") {
        return;
      }

      const fileBuf = await fs.promises.readFile(prepared.filePath);
      const fileHash = crypto.createHash("sha256").update(fileBuf).digest("hex");
      const storageKey = `tracks/${track.provider}/${track.id}/${fileHash.slice(0, 16)}_${prepared.fileName.replace(/[^a-zA-Z0-9._-]/g, "_")}`;

      await putStoredObject(storageKey, fileBuf, prepared.mimeType);
      await db.update(downloads).set({ progress: 80, storageKey, fileSize: fileBuf.length }).where(eq(downloads.id, job.id));

      if (job.chatId) {
        await sendAudioToChat({
          chatId: job.chatId,
          filePath: prepared.filePath,
          fileName: prepared.fileName,
          mimeType: prepared.mimeType,
          track,
          qualityLabel: prepared.qualityLabel,
        });
      }

      await db.transaction(async (tx) => {
        await tx
          .update(downloads)
          .set({ status: "done", progress: 100, finishedAt: new Date(), storageKey, fileSize: fileBuf.length })
          .where(eq(downloads.id, job.id));

        await tx
          .update(tracks)
          .set({
            downloadCount: sql`${tracks.downloadCount} + 1`,
            fileHash: track.fileHash ?? fileHash,
          })
          .where(eq(tracks.id, track.id));
      });

      await updateJobStatus(
        job,
        `✅ <b>Delivered</b>\n<b>${escHtml(track.title)}</b> — ${escHtml(track.artist)}\n<i>${escHtml(prepared.qualityLabel)}</i>`,
      );
    } finally {
      await prepared.cleanup();
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const [latest] = await db.select({ status: downloads.status }).from(downloads).where(eq(downloads.id, job.id)).limit(1);
    if (latest?.status === "cancelled") {
      await updateJobStatus(job, `❌ <b>Cancelled</b>\n<b>${escHtml(track.title)}</b> — ${escHtml(track.artist)}`);
      return;
    }

    log("warn", "worker", "Download job failed", { jobId: job.id, trackId: track.id, error: msg });
    await db
      .update(downloads)
      .set({ status: "failed", error: msg.slice(0, 500), finishedAt: new Date() })
      .where(eq(downloads.id, job.id));

    await updateJobStatus(
      job,
      `❌ <b>Download failed</b>\n<b>${escHtml(track.title)}</b> — ${escHtml(track.artist)}\n<i>${escHtml(msg.slice(0, 200))}</i>`,
      [[{ text: "Retry", callback_data: `v1:dl:${track.id}:${job.quality}` }, { text: "Menu", callback_data: "v1:menu:main" }]],
    );

    if (!job.statusMessageId && job.chatId) {
      await sendMessage(job.chatId, `❌ Failed to deliver <b>${escHtml(track.title)}</b>: ${escHtml(msg.slice(0, 200))}`).catch(() => undefined);
    }
  } finally {
    activeControllers.delete(job.id);
    void tg;
  }
}

export async function runQueueTick(batchSize = 2): Promise<number> {
  const rows = await db
    .select({ id: downloads.id })
    .from(downloads)
    .where(inArray(downloads.status, ["queued"]))
    .orderBy(asc(downloads.id))
    .limit(Math.max(1, Math.min(10, batchSize)));

  if (!rows.length) return 0;
  await Promise.allSettled(rows.map((r) => processDownloadJob(r.id)));
  return rows.length;
}
