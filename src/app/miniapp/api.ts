export interface Track {
  id: number;
  provider: string;
  title: string;
  artist: string;
  album: string | null;
  durationSec: number | null;
  artworkUrl: string | null;
  sourceUrl: string | null;
  downloadable: boolean;
  canPlay: boolean;
  license: string | null;
  licenseUrl: string | null;
  sourceQuality: string | null;
  archived: boolean;
  fileFormat: string | null;
  fileBitrate: number | null;
  downloadCount: number;
  playUrl?: string | null;
  favorite?: boolean;
  qualities?: { value: string; label: string }[];
}

export interface Job {
  id: number;
  status: "queued" | "processing" | "done" | "failed" | "cancelled";
  stage: string;
  progress: number;
  quality: string;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
  bytes: number | null;
  bitrate: number | null;
  track: Track;
  fileUrl?: string;
  position?: number;
}

export interface Me {
  id: number;
  name: string;
  username: string | null;
  isGuest: boolean;
  plan: string;
  planName: string;
  premiumUntil: string | null;
  quality: string;
  status: string;
  usedToday: number;
  dailyLimit: number;
  showDonor: boolean;
  canReceiveInTelegram: boolean;
}

export interface Config {
  brand: { name: string; tagline: string; accent: string; supportUsername: string; supportUrl: string };
  donation: { enabled: boolean; amounts: number[]; thankYou: string };
  texts: { about: string; support: string; privacy: string; terms: string };
  maintenance: boolean;
  botUsername: string | null;
  plans: { key: string; name: string; description: string; priceStars: number; durationDays: number; features: string[]; dailyLimit: number; maxFileMb: number }[];
  ffmpeg: boolean;
}

export class ApiFail extends Error {
  constructor(message: string, public status: number, public code: string) {
    super(message);
  }
}

let token = "";
export const setToken = (t: string) => (token = t);
export const getToken = () => token;

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api/miniapp/${path}`, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.body ? { "content-type": "application/json" } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiFail(data.error ?? `Request failed (${res.status})`, res.status, data.code ?? "error");
  return data as T;
}

/** Texts from the admin dashboard may contain Telegram-HTML. Render as plain text (never as HTML). */
export function stripHtml(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\{(\w+)\}/g, "");
}

export function fmtDuration(sec?: number | null): string {
  if (!sec) return "–";
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
}

export function fmtBytes(n?: number | null): string {
  if (!n) return "–";
  return n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`;
}
