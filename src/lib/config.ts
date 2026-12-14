import path from "node:path";

/**
 * Centralised environment configuration. Always read lazily so tests can change env.
 * Secrets are only ever read here and never returned to clients (see configStatus()).
 */
function num(v: string | undefined, d: number): number {
  if (v === undefined || v === "") return d;
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

/** Env values often arrive with stray whitespace/newlines or wrapping quotes when pasted into a dashboard. */
function clean(v: string | undefined): string {
  return (v ?? "").trim().replace(/^(["'`])([\s\S]*)\1$/, "$2").trim();
}

export function cfg() {
  const e = process.env;
  const appUrl = (e.APP_URL || (e.RAILWAY_PUBLIC_DOMAIN ? `https://${e.RAILWAY_PUBLIC_DOMAIN}` : "")).replace(/\/+$/, "");
  return {
    nodeEnv: e.NODE_ENV || "development",
    botToken: clean(e.TELEGRAM_BOT_TOKEN),
    botUsername: (e.TELEGRAM_BOT_USERNAME || "").replace(/^@/, ""),
    webhookSecret: clean(e.TELEGRAM_WEBHOOK_SECRET),
    appUrl,
    sessionSecret: e.SESSION_SECRET || "",
    adminUsername: e.ADMIN_USERNAME || "",
    adminPassword: e.ADMIN_PASSWORD || "",
    adminTelegramIds: (e.ADMIN_TELEGRAM_IDS || "")
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0),
    jamendoClientId: e.JAMENDO_CLIENT_ID || "",
    audiusAppName: e.AUDIUS_APP_NAME || "TelegramMusicPlatform",
    // Optional YouTube discovery/trending signals (backend-only, never surfaced in UI).
    youtubeApiKey: clean(e.YOUTUBE_API_KEY),
    youtubeRegion: (() => {
      const r = clean(e.YOUTUBE_REGION).toUpperCase();
      return /^[A-Z]{2}$/.test(r) ? r : "BD";
    })(),
    storageDir: e.STORAGE_DIR || path.resolve(process.cwd(), "storage", "archive"),
    tmpDir: e.TMP_DIR || path.resolve(process.cwd(), "storage", "tmp"),
    workerEnabled: e.WORKER_ENABLED !== "false",
    workerConcurrency: Math.max(1, Math.min(16, num(e.WORKER_CONCURRENCY, 2))),
    telegramUploadLimitMb: num(e.TELEGRAM_UPLOAD_LIMIT_MB, 50),
    ffmpegPath: e.FFMPEG_PATH || "ffmpeg",
    downloadTimeoutSec: num(e.DOWNLOAD_TIMEOUT_SEC, 180),
    stallTimeoutSec: num(e.DOWNLOAD_STALL_TIMEOUT_SEC, 30),
    archiveRetentionDays: num(e.ARCHIVE_RETENTION_DAYS, 0), // 0 = keep forever
    archiveMaxGb: num(e.ARCHIVE_MAX_GB, 0), // 0 = unlimited
    tmpMaxAgeMin: num(e.TMP_MAX_AGE_MIN, 60),
  };
}

/** Safe, secret-free view of configuration state for the admin dashboard. */
export function configStatus() {
  const c = cfg();
  return {
    telegramBotToken: !!c.botToken,
    telegramWebhookSecret: !!c.webhookSecret,
    appUrl: c.appUrl || null,
    sessionSecret: !!c.sessionSecret,
    adminTelegramIds: c.adminTelegramIds.length,
    jamendoClientId: !!c.jamendoClientId,
    audiusAppName: c.audiusAppName,
    youtubeEnabled: !!c.youtubeApiKey,
    youtubeRegion: c.youtubeRegion,
    workerEnabled: c.workerEnabled,
    workerConcurrency: c.workerConcurrency,
    storageDir: c.storageDir,
    telegramUploadLimitMb: c.telegramUploadLimitMb,
    archiveRetentionDays: c.archiveRetentionDays,
    archiveMaxGb: c.archiveMaxGb,
    nodeEnv: c.nodeEnv,
  };
}
