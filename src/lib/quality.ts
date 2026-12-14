/**
 * Pure business rules for quality selection and download limits.
 * Kept free of I/O so they can be unit-tested exhaustively.
 */

export type QualityChoice = "original" | "320" | "192" | "128";
export const QUALITY_CHOICES: QualityChoice[] = ["original", "320", "192", "128"];

export interface ResolvedQuality {
  /** null = deliver the original file untouched */
  targetBitrate: number | null;
  label: string;
  note?: string;
}

/**
 * Never advertises/produces a quality the source does not provide:
 *  - we can only transcode DOWN, never up;
 *  - the plan's maxBitrate (0 = unlimited) caps the result;
 *  - without ffmpeg we can only deliver the original.
 */
export function resolveQuality(
  requested: string,
  opts: { planMaxBitrate: number; sourceBitrateKbps?: number | null; ffmpeg: boolean },
): ResolvedQuality {
  const want = requested === "original" ? 0 : Number(requested) || 0;
  const cap = opts.planMaxBitrate > 0 ? opts.planMaxBitrate : Infinity;
  const src = opts.sourceBitrateKbps && opts.sourceBitrateKbps > 0 ? opts.sourceBitrateKbps : null;

  let target = want === 0 ? Infinity : want;
  target = Math.min(target, cap);

  if (src !== null && target >= src) return { targetBitrate: null, label: `Original (${src} kbps)` };
  if (target === Infinity) return { targetBitrate: null, label: "Original" };
  if (!opts.ffmpeg) return { targetBitrate: null, label: "Original", note: "Conversion unavailable on this server; delivering the original file." };
  return { targetBitrate: target, label: `MP3 ${target} kbps` };
}

export function availableQualities(opts: { planMaxBitrate: number; sourceBitrateKbps?: number | null; ffmpeg: boolean }): { value: QualityChoice; label: string }[] {
  const out: { value: QualityChoice; label: string }[] = [{ value: "original", label: "Original (best available)" }];
  if (!opts.ffmpeg) return out;
  for (const q of [320, 192, 128]) {
    if (opts.planMaxBitrate > 0 && q > opts.planMaxBitrate) continue;
    if (opts.sourceBitrateKbps && q >= opts.sourceBitrateKbps) continue;
    out.push({ value: String(q) as QualityChoice, label: `MP3 ${q} kbps` });
  }
  return out;
}

export type Denial = { ok: false; code: string; message: string };

export function checkDownloadAllowed(i: {
  userStatus: string;
  dailyLimit: number;
  usedToday: number;
  activeJobs: number;
  concurrentLimit: number;
  trackDownloadable: boolean;
}): { ok: true } | Denial {
  if (i.userStatus !== "active") return { ok: false, code: "restricted", message: "Your account is restricted. Contact support." };
  if (!i.trackDownloadable)
    return { ok: false, code: "not_downloadable", message: "This track is not available for download (license/source does not permit it). You can still open the source page." };
  if (i.dailyLimit >= 0 && i.usedToday >= i.dailyLimit)
    return { ok: false, code: "daily_limit", message: `Daily download limit reached (${i.dailyLimit}). Upgrade to Premium or try again tomorrow.` };
  if (i.activeJobs >= i.concurrentLimit)
    return { ok: false, code: "busy", message: "You already have the maximum number of active downloads. Wait for one to finish or cancel it." };
  return { ok: true };
}

export function effectivePlanKey(u: { plan: string; premiumUntil: Date | null }, now = new Date()): string {
  return u.plan !== "free" && u.premiumUntil && u.premiumUntil.getTime() > now.getTime() ? u.plan : "free";
}

export function addPremiumDays(current: Date | null, days: number, now = new Date()): Date {
  const base = current && current.getTime() > now.getTime() ? current : now;
  return new Date(base.getTime() + days * 86400_000);
}

/**
 * Display helper for daily limits: negative = unlimited (e.g. Premium).
 * Free plans always have a positive limit (enforced in admin routes).
 */
export function formatDailyLimit(limit: number): string {
  return limit < 0 ? "Unlimited" : String(limit);
}

export function formatDuration(sec?: number | null): string {
  if (!sec || sec <= 0) return "–";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function formatBytes(n?: number | null): string {
  if (!n) return "–";
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function progressBar(pct: number, width = 10): string {
  const p = Math.max(0, Math.min(100, Math.round(pct)));
  const filled = Math.round((p / 100) * width);
  return "▰".repeat(filled) + "▱".repeat(width - filled) + ` ${p}%`;
}
