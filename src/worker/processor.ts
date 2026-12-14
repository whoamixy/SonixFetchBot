/**
 * Worker job processor: downloads, validates, archives, converts and delivers.
 *
 * Hardened end-to-end contract:
 *  - Explicit re-check of the track's authorised-download flag before any network use.
 *  - SSRF guard on every remote URL (scheme allow-list + private-host block) before fetch.
 *  - Multi-source fallback via the link-bypass engine (direct route → other enabled providers).
 *  - Size cap + stall/total timeouts + abort/DB cancellation polling on every download.
 *  - Magic-byte + metadata validation, SHA-256 dedupe, safe path joins, temp cleanup in finally.
 *  - Never logs or forwards secrets; user-facing messages stay honest and generic.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { downloads, tracks, type Download, type Plan, type Track } from "@/db/schema";
import { editMessage, sendMessage, tg, tgUpload, TelegramError, type Keyboard } from "@/bot/telegram";
import { cfg } from "@/lib/config";
import { log } from "@/lib/log";
import { checkDownloadAllowed, formatBytes, progressBar, resolveQuality } from "@/lib/quality";
import { assertFileUrlAllowed, escHtml, safeUrl, sanitizeFilename } from "@/lib/security";
import { getSetting } from "@/lib/settings";
import { NotAuthorizedError } from "@/providers/types";
import { AudioValidationError, ffmpegAvailable, hashFile, tagAudio, transcodeToMp3, validateAudioFile } from "@/services/audio";
import { ensureTmpDir, getStorage } from "@/services/storage";
import { getTrack } from "@/services/tracks";
import { activeJobs, dailyLimitFor, downloadsToday, getUser, getUserPlan } from "@/services/users";
import { buildDownloadCandidates, type ResolvedCandidate, type AttemptLog } from "@/lib/link-bypass";

export class PermanentError extends Error {}
export class CancelledError extends Error {
  constructor() {
    super("Cancelled");
    this.name = "CancelledError";
  }
}

const MB = 1024 * 1024;

/** Guard that maps URL-safety rejections onto permanent job errors (no retry). */
function guardUrl(raw: string): URL {
  try {
    return assertFileUrlAllowed(raw);
  } catch (e) {
    throw new PermanentError(e instanceof Error ? e.message : "URL is invalid");
  }
}

/* ---------------------------------------------------------------- network */

/** Streams a remote file to disk with size cap, stall detection, total timeout and cancellation. */
export async function downloadToFile(
  url: string,
  dest: string,
  opts: { maxBytes: number; signal?: AbortSignal; stallMs: number; totalMs: number; onProgress?: (received: number, total: number | null) => void },
): Promise<number> {
  guardUrl(url);
  const stall = new AbortController();
  const signals = [stall.signal, AbortSignal.timeout(opts.totalMs)];
  if (opts.signal) signals.push(opts.signal);
  const signal = AbortSignal.any(signals);
  let timer: NodeJS.Timeout | undefined;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stall.abort(new Error("Download stalled")), opts.stallMs);
  };
  arm();
  const out = fs.createWriteStream(dest);
  out.on("error", () => undefined);
  try {
    const res = await fetch(url, { signal, headers: { "User-Agent": "TelegramMusicPlatform/1.0", Accept: "audio/*,*/*;q=0.5" } });
    if (!res.ok || !res.body) {
      if (res.status >= 400 && res.status < 500 && res.status !== 429 && res.status !== 408) throw new PermanentError(`Source refused the download (HTTP ${res.status})`);
      throw new Error(`Source error (HTTP ${res.status})`);
    }
    if (/text\/html|application\/json/i.test(res.headers.get("content-type") ?? "")) throw new PermanentError("Source did not return an audio file");
    const total = Number(res.headers.get("content-length")) || null;
    if (total && total > opts.maxBytes) throw new PermanentError(`File is ${formatBytes(total)}, above your plan limit of ${formatBytes(opts.maxBytes)}`);
    const reader = res.body.getReader();
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      arm();
      received += value.length;
      if (received > opts.maxBytes) throw new PermanentError(`File exceeds your plan limit of ${formatBytes(opts.maxBytes)}`);
      if (!out.write(value)) await new Promise<void>((r) => out.once("drain", () => r()));
      opts.onProgress?.(received, total);
    }
    await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
    if (total && received < total) throw new Error("Download ended early");
    return received;
  } catch (e) {
    out.destroy();
    await fs.promises.rm(dest, { force: true });
    if (opts.signal?.aborted) throw new CancelledError();
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchCover(url: string | null): Promise<{ buf: Buffer; mime: string } | undefined> {
  const safe = safeUrl(url);
  if (!safe) return undefined;
  try {
    assertFileUrlAllowed(safe);
    const res = await fetch(safe, { signal: AbortSignal.timeout(6000) });
    const mime = res.headers.get("content-type")?.split(";")[0] ?? "";
    if (!res.ok || !/^image\/(jpeg|png)$/.test(mime)) return undefined;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 0 && buf.length < 3 * MB ? { buf, mime } : undefined;
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------ deliverable */

export interface Deliverable {
  path: string;
  ext: string;
  mime: string;
  bitrate: number | null;
  original: boolean;
  label: string;
  size: number;
}

/** Picks (and if necessary creates) the file variant matching the user's quality + plan. */
export async function prepareDeliverable(track: Track, plan: Plan, quality: string): Promise<Deliverable> {
  if (!track.filePath) throw new PermanentError("Track is not archived");
  const storage = getStorage();
  const orig = storage.absolutePath(track.filePath);
  const ext = track.fileFormat ?? "mp3";
  const mimes: Record<string, string> = { mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", flac: "audio/flac", wav: "audio/wav", aac: "audio/aac" };
  const q = resolveQuality(quality, { planMaxBitrate: plan.maxBitrate, sourceBitrateKbps: track.fileBitrate, ffmpeg: ffmpegAvailable() });
  if (!q.targetBitrate) {
    const st = await fs.promises.stat(orig);
    return { path: orig, ext, mime: mimes[ext] ?? "application/octet-stream", bitrate: track.fileBitrate, original: true, label: q.label, size: st.size };
  }
  const dir = await ensureTmpDir("variants");
  const out = path.join(dir, `${track.id}-${q.targetBitrate}.mp3`);
  if (!fs.existsSync(out)) {
    const partial = `${out}.${process.pid}.${Date.now()}.part.mp3`;
    try {
      await transcodeToMp3(orig, partial, q.targetBitrate);
      await fs.promises.rename(partial, out);
    } catch (e) {
      await fs.promises.rm(partial, { force: true });
      throw e;
    }
  }
  const st = await fs.promises.stat(out);
  return { path: out, ext: "mp3", mime: "audio/mpeg", bitrate: q.targetBitrate, original: false, label: q.label, size: st.size };
}

export function trackCaption(t: Track, brand: string): string {
  const lines = [`<b>${escHtml(t.title)}</b>`, `${escHtml(t.artist)}`];
  if (t.album) lines.push(`${escHtml(t.album)}`);
  const lic = safeUrl(t.licenseUrl);
  if (t.license) lines.push(` License: ${lic ? `<a href="${escHtml(lic)}">${escHtml(t.license)}</a>` : escHtml(t.license)}`);
  const src = safeUrl(t.sourceUrl);
  if (src) lines.push(`<a href="${escHtml(src)}">Source</a>`);
  lines.push(`\nvia ${escHtml(brand)}`);
  return lines.join("\n").slice(0, 1000);
}

/** Sends the audio to a chat. Uses a cached Telegram file_id when delivering the original file. */
export async function sendTrackToChat(track: Track, chatId: number, d: Deliverable): Promise<string | null> {
  const brand = (await getSetting("bot.branding")).name;
  const base = { chat_id: chatId, caption: trackCaption(track, brand), parse_mode: "HTML", title: track.title.slice(0, 200), performer: track.artist.slice(0, 200), duration: track.durationSec ?? undefined };
  if (d.original && track.telegramFileId) {
    try {
      const msg = await tg("sendAudio", { ...base, audio: track.telegramFileId });
      return msg?.audio?.file_id ?? track.telegramFileId;
    } catch (e) {
      if (!(e instanceof TelegramError) || e.code !== 400) throw e; // stale file_id → fall back to upload
    }
  }
  const limit = cfg().telegramUploadLimitMb * MB;
  if (d.size > limit) throw new PermanentError(`File is ${formatBytes(d.size)}; Telegram bots can upload at most ${cfg().telegramUploadLimitMb} MB. Use the Mini App to download it instead.`);
  const buf = await fs.promises.readFile(d.path);
  const filename = `${sanitizeFilename(`${track.artist} - ${track.title}`)}.${d.ext}`;
  const msg = await tgUpload("sendAudio", base, "audio", new Blob([new Uint8Array(buf)], { type: d.mime }), filename);
  return d.original ? (msg?.audio?.file_id ?? null) : null;
}

/* -------------------------------------------------------------- job runner */

export const STAGE_TEXT: Record<string, string> = {
  queued: "⏳ Queued",
  starting: "🚀 Starting",
  authorizing: "🔒 Verifying authorization",
  downloading: "⬇️ Downloading",
  validating: "🔎 Validating",
  tagging: "🏷️ Tagging & archiving",
  cached: "📀 Found in archive",
  converting: "🎵 Converting",
  uploading: "📤 Sending to Telegram",
  retrying: "⚠️ Temporary problem — retrying",
};

function statusKeyboard(jobId: number): Keyboard {
  return [[{ text: "❌ Cancel", callback_data: `v1:cx:${jobId}` }]];
}

export function describeError(e: unknown): string {
  if (e instanceof PermanentError || e instanceof NotAuthorizedError || e instanceof AudioValidationError) return e.message;
  if (e instanceof Error && /timed out|stalled|aborted|timeout/i.test(e.message)) return "The source took too long to respond.";
  return "A temporary problem occurred while fetching this track.";
}

function describeAttempts(attempts: AttemptLog[]): string {
  const parts = attempts.filter((a) => !a.ok && a.reason).map((a) => `${a.via === "direct" ? "primary" : "fallback"}: ${a.reason}`);
  if (!parts.length) return "No authorised source could be used for this track.";
  return parts.join("; ").slice(0, 180);
}

export async function processJob(job: Download): Promise<void> {
  const ac = new AbortController();
  const tmpFiles: string[] = [];
  let lastDb = 0;
  let lastTg = 0;
  let track: Track | null = null;

  const report = async (stage: string, progress: number, force = false) => {
    const now = Date.now();
    if (ac.signal.aborted) return;
    if (force || now - lastDb > 800) {
      lastDb = now;
      await db.update(downloads).set({ stage, progress: Math.round(progress) }).where(eq(downloads.id, job.id)).catch(() => undefined);
    }
    if (job.chatId && job.statusMessageId && track && (force || now - lastTg > 2500)) {
      lastTg = now;
      const text = `${STAGE_TEXT[stage] ?? stage}\n<b>${escHtml(track.title)}</b> — ${escHtml(track.artist)}\n${progressBar(progress)}`;
      await editMessage(job.chatId, job.statusMessageId, text, stage === "uploading" ? undefined : statusKeyboard(job.id)).catch(() => undefined);
    }
  };

  const monitor = setInterval(async () => {
    try {
      const [r] = await db.update(downloads).set({ heartbeatAt: new Date() }).where(eq(downloads.id, job.id)).returning({ status: downloads.status });
      if (r?.status === "cancelled") ac.abort(new CancelledError());
    } catch {
      /* ignore */
    }
  }, 1500);

  try {
    track = await getTrack(job.trackId);
    const user = await getUser(job.userId);
    if (!track || !user) throw new PermanentError("Track or user no longer exists");
    if (user.status !== "active") throw new PermanentError("Your account is restricted");
    // Admin kill switch (same as the queue choke point): nothing downloads mid-flight
    // once the admin has disabled downloads.
    const features = await getSetting("app.features");
    if (!features.downloadsEnabled) throw new PermanentError("Downloads are currently disabled. Please try again later.");
    const plan = await getUserPlan(user);
    // Quota re-check at the worker boundary (the queue gate is the primary check; defence in depth).
    const usedToday = await downloadsToday(user.id, job.id);
    // The current job is already in 'processing' — exclude it or a 1-concurrency free plan could never run.
    const active = await activeJobs(user.id, job.id);
    const verdict = checkDownloadAllowed({
      userStatus: user.status,
      dailyLimit: dailyLimitFor(user, plan),
      usedToday,
      activeJobs: active,
      concurrentLimit: plan.concurrentJobs,
      trackDownloadable: track.downloadable && !track.hidden,
    });
    if (!verdict.ok) throw new PermanentError(verdict.message);
    const storage = getStorage();
    const c = cfg();
    await report("starting", 1, true);

    const cached = !!(track.fileHash && track.filePath && (await storage.exists(track.filePath)));
    if (cached) {
      if (track.fileSize && track.fileSize > plan.maxFileMb * MB) throw new PermanentError(`File is ${formatBytes(track.fileSize)}, above your plan limit of ${plan.maxFileMb} MB`);
      await report("cached", 70, true);
    } else {
      // Authorization & flag re-checked right before any network use.
      if (!track.downloadable) throw new PermanentError("This track is not available for download (license/source does not permit it). You can still open the source page.");
      await report("authorizing", 3, true);

      const resolution = await buildDownloadCandidates({
        providerKey: track.provider,
        externalId: track.externalId,
        trackMeta: { title: track.title, artist: track.artist, album: track.album },
        signal: ac.signal,
        timeoutMs: 10_000,
        fallbackEnabled: features.fallbackEnabled,
      });
      if (!resolution.candidates.length) {
        const attempts = resolution.attempts.filter((a) => !a.ok);
        const msg = describeAttempts(attempts);
        const permanent = attempts.length > 0 && attempts.every((a) => a.permanent);
        throw permanent ? new PermanentError(msg) : new Error(msg);
      }

      const dir = await ensureTmpDir();
      const part = path.join(dir, `job-${job.id}-${crypto.randomBytes(6).toString("hex")}.part`);
      tmpFiles.push(part);

      let chosen: ResolvedCandidate | null = null;
      let received = 0;
      let downloadError: unknown = null;
      let lastPermanent: unknown = null;
      for (const cand of resolution.candidates) {
        if (ac.signal.aborted) throw new CancelledError();
        try {
          guardUrl(cand.url);
          received = await downloadToFile(cand.url, part, {
            maxBytes: plan.maxFileMb * MB,
            signal: ac.signal,
            stallMs: c.stallTimeoutSec * 1000,
            totalMs: c.downloadTimeoutSec * 1000,
            onProgress: (rec, total) => void report("downloading", total ? 5 + (rec / total) * 60 : Math.min(60, 5 + rec / MB), false),
          });
          chosen = cand;
          break;
        } catch (e) {
          if (ac.signal.aborted || e instanceof CancelledError) throw new CancelledError();
          downloadError = e;
          if (e instanceof PermanentError) lastPermanent = e;
          log("warn", "download", "Download candidate failed", { jobId: job.id, provider: cand.remote.provider, via: cand.via, error: e instanceof Error ? e.message : String(e) });
        }
      }
      if (!chosen) {
        if (lastPermanent) throw lastPermanent;
        throw downloadError ?? new Error("All download candidates failed");
      }
      if (ac.signal.aborted) throw new CancelledError();
      await report("validating", 68, true);

      const valid = await validateAudioFile(part, { maxBytes: plan.maxFileMb * MB });
      const rawHash = await hashFile(part);
      await report("tagging", 74, true);
      const exists = await db.select({ p: tracks.filePath }).from(tracks).where(eq(tracks.fileHash, rawHash)).limit(1);
      const key = exists[0]?.p && (await storage.exists(exists[0].p)) ? exists[0].p : null;
      let filePath = key;
      let size = valid.size;
      if (!filePath) {
        const cover = await fetchCover(track.artworkUrl);
        tagAudio(part, valid.format, { title: track.title, artist: track.artist, album: track.album, comment: track.license ? `License: ${track.license}${track.licenseUrl ? ` (${track.licenseUrl})` : ""}` : undefined }, cover);
        const put = await storage.put(part, rawHash, valid.ext);
        filePath = put.key;
        size = (await fs.promises.stat(storage.absolutePath(put.key))).size;
      }
      const [updated] = await db
        .update(tracks)
        .set({
          fileHash: rawHash,
          filePath,
          fileSize: size,
          fileFormat: valid.ext,
          fileBitrate: valid.bitrateKbps,
          durationSec: track.durationSec ?? valid.durationSec,
          license: track.license ?? chosen.license ?? null,
          licenseUrl: track.licenseUrl ?? chosen.licenseUrl ?? null,
          archivedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(tracks.id, track.id))
        .returning();
      track = updated;
    }
    if (ac.signal.aborted) throw new CancelledError();

    await report("converting", 80, true);
    const d = await prepareDeliverable(track, plan, job.quality);

    let delivered = false;
    if (job.source === "bot" && job.chatId) {
      await report("uploading", 90, true);
      const fileId = await sendTrackToChat(track, job.chatId, d);
      delivered = true;
      if (fileId && fileId !== track.telegramFileId) await db.update(tracks).set({ telegramFileId: fileId }).where(eq(tracks.id, track.id));
    }

    const [done] = await db
      .update(downloads)
      .set({ status: "done", stage: "done", progress: 100, completedAt: new Date(), bytes: d.size, resultBitrate: d.bitrate, delivered, error: null })
      .where(sql`${downloads.id} = ${job.id} and ${downloads.status} = 'processing'`)
      .returning();
    if (done) {
      await db.update(tracks).set({ downloadCount: sql`${tracks.downloadCount} + 1`, lastAccessedAt: new Date() }).where(eq(tracks.id, track.id));
      if (job.chatId && job.statusMessageId) {
        await editMessage(job.chatId, job.statusMessageId, `✅ <b>${escHtml(track.title)}</b> — ${escHtml(track.artist)}\n${escHtml(d.label)} • ${formatBytes(d.size)}`, [[{ text: "Menu", callback_data: "v1:menu:main" }]]).catch(() => undefined);
      }
      log("info", "download", "Download completed", { jobId: job.id, trackId: track.id, bytes: d.size, quality: d.label });
    }
  } catch (e) {
    await handleFailure(job, track, e, ac.signal.aborted);
  } finally {
    clearInterval(monitor);
    await Promise.all(tmpFiles.map((f) => fs.promises.rm(f, { force: true }).catch(() => undefined)));
  }
}

async function handleFailure(job: Download, track: Track | null, e: unknown, aborted: boolean) {
  const notify = async (text: string) => {
    if (!job.chatId) return;
    const kb: Keyboard = [[{ text: "Menu", callback_data: "v1:menu:main" }]];
    try {
      if (job.statusMessageId) await editMessage(job.chatId, job.statusMessageId, text, kb);
      else await sendMessage(job.chatId, text, kb);
    } catch {
      /* user may have blocked the bot */
    }
  };

  if (e instanceof CancelledError || aborted) {
    await db.update(downloads).set({ status: "cancelled", stage: "cancelled", completedAt: new Date() }).where(sql`${downloads.id} = ${job.id} and ${downloads.status} in ('processing','cancelled')`);
    await notify("❌ Download cancelled.");
    log("info", "download", "Download cancelled", { jobId: job.id });
    return;
  }

  const permanent = e instanceof PermanentError || e instanceof NotAuthorizedError || e instanceof AudioValidationError;
  const message = describeError(e);
  const raw = e instanceof Error ? e.message : String(e);

  if (!permanent && job.attempts < job.maxAttempts) {
    const delaySec = 5 * 2 ** (job.attempts - 1);
    await db
      .update(downloads)
      .set({ status: "queued", stage: "retrying", progress: 0, error: message, runAfter: new Date(Date.now() + delaySec * 1000) })
      .where(sql`${downloads.id} = ${job.id} and ${downloads.status} = 'processing'`);
    log("warn", "download", "Download failed, will retry", { jobId: job.id, attempt: job.attempts, delaySec, error: raw });
    if (job.chatId && job.statusMessageId && track) await editMessage(job.chatId, job.statusMessageId, `⚠️ Temporary problem — retrying in ${delaySec}s (attempt ${job.attempts}/${job.maxAttempts})`, statusKeyboard(job.id)).catch(() => undefined);
    return;
  }

  await db.update(downloads).set({ status: "failed", stage: "failed", error: message, completedAt: new Date() }).where(sql`${downloads.id} = ${job.id} and ${downloads.status} = 'processing'`);
  log("error", "download", "Download failed", { jobId: job.id, trackId: job.trackId, error: raw });
  await notify(`❌ <b>Download failed</b>\n${escHtml(message)}`);
}
