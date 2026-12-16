import { eq } from "drizzle-orm";
import { db } from "@/db";
import { settings } from "@/db/schema";

/** Admin-editable configuration groups with safe defaults. */
export const DEFAULTS = {
  "bot.branding": {
    name: "Melodia",
    tagline: "Open-licensed music, delivered to Telegram",
    supportUsername: "",
    supportUrl: "",
    accent: "#b8d65b",
  },
  "bot.texts": {
    welcome:
      "👋 <b>Hi {name}!</b> Welcome to <b>{brand}</b> 🎧\n\n🎵 <b>Find, stream and download</b> open-licensed music — public-domain, Creative Commons and similar.\n\n🔎 <b>Search</b> a song, artist or album in seconds.\n🎧 <b>Choose a quality</b> that fits you — original or MP3 320/192/128 kbps.\n💎 <b>Free-friendly limits</b> — no card required. Premium unlocks higher daily quotas and priority processing.\n\n<i>Type a song, or tap Search below.</i>",
    help:
      "🔧 <b>How to use {brand}</b>\n\n🔎 <b>Search</b> — send a song, artist or album name, or use the Search button.\n🎵 <b>Pick a track</b> — only tracks licensed for download are offered; previews are for listen-only tracks.\n🎧 <b>Choose quality</b> — Original or MP3 320/192/128 kbps. The bot never up-scales a low-quality source.\n💎 <b>Premium</b> — /premium shows plans, higher limits, bigger files and priority processing.\n⚙️ <b>Your settings</b> — /settings for plan and limits, /quality to change your default quality.\n❌ <b>/cancel</b> — stop your active downloads.\n/help — this message. /terms and /privacy — policies.\n\nOnly tracks whose license allows downloading are offered.",
    about:
      "ℹ️ <b>{brand}</b>\n{tagline}\n\nWe help you discover and download openly licensed music — free, transparent and fast. Tracks come from licensed catalogues; we never bypass DRM or paywalls. 🛡️",
    privacy:
      "<b>Privacy Policy</b>\n\nWe store only what the service needs — your Telegram ID, public name, plan and download history — to find tracks, enforce limits and keep the service running. We do not sell data. You can block the bot at any time; we will stop collecting beyond what you leave behind.",
    terms:
      "<b>Terms of Service</b>\n\nYou may only use tracks in a license that allows downloading. Attribution is shown with every download. Respect other people's work — abuse may result in restriction.",
    premiumIntro: "💎 <b>Premium Membership</b>\nHigher daily limits, bigger files, original quality and priority processing — for music lovers who want it all.",
    donateIntro: "❤️ <b>Support {brand}</b>\nIf open-licensed music reaches you, you are welcome to chip in. Donations are processed in Telegram Stars — no card, nothing beyond what you tap.",
    supportInfo: "❓ <b>Need help?</b>\nReply to this message or use the support link below — we will look into it and reply as soon as we can.",
  },
  "bot.buttons": {
    search: "🔎 Search",
    popular: "🔥 Popular",
    recent: "🕐 Recent",
    library: "📚 Library",
    quality: "🎧 Quality",
    premium: "💎 Premium",
    donate: "❤️ Donate",
    settings: "⚙️ Settings",
    help: "❓ Help",
    about: "ℹ️ About",
    miniapp: "📱 Mini App",
    back: "◀️ Back",
    menu: "🏠 Menu",
  },
  "bot.menu": {
    items: ["search", "popular", "recent", "library", "quality", "premium", "donate", "settings", "help", "about"] as string[],
  },
  "bot.announcement": { enabled: false, text: "" },
  /** Italic "Last updated" line on the /privacy screen (ISO date, admin-editable). */
  "privacy.updatedAt": {
    value: "2026-12-14",
  },
  "bot.notifications": { premiumExpiryReminder: true, welcomeOnStart: true },
  "bot.donation": { enabled: true, amounts: [25, 50, 100, 250, 500] as number[], thankYou: "❤️ Thank you for supporting us — you keep the lights on." },
  "app.features": { allowWebGuest: true, maintenance: false, resultLimit: 15, downloadsEnabled: true, fallbackEnabled: true },
};

export type SettingKey = keyof typeof DEFAULTS;
export type SettingValue<K extends SettingKey> = (typeof DEFAULTS)[K];
export const SETTING_KEYS = Object.keys(DEFAULTS) as SettingKey[];

const cache = new Map<string, { at: number; value: unknown }>();
const TTL = 10_000;

export async function getSetting<K extends SettingKey>(key: K): Promise<{ [P in keyof SettingValue<K>]: SettingValue<K>[P] }> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value as never;
  let stored: unknown = null;
  try {
    const rows = await db.select().from(settings).where(eq(settings.key, key)).limit(1);
    stored = rows[0]?.value ?? null;
  } catch {
    /* table may not exist yet → defaults */
  }
  const value = { ...DEFAULTS[key], ...(stored && typeof stored === "object" ? (stored as object) : {}) };
  cache.set(key, { at: Date.now(), value });
  return value as never;
}

/** Accepts only known keys; unknown fields are dropped; types must match the default's types. */
export function sanitizeSetting(key: SettingKey, input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid settings payload");
  const defaults = DEFAULTS[key] as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, def] of Object.entries(defaults)) {
    const v = (input as Record<string, unknown>)[k];
    if (v === undefined) continue;
    if (typeof def === "string" && typeof v === "string") out[k] = v.slice(0, 4000);
    else if (typeof def === "boolean" && typeof v === "boolean") out[k] = v;
    else if (typeof def === "number" && typeof v === "number" && Number.isFinite(v)) out[k] = v;
    else if (Array.isArray(def) && Array.isArray(v)) {
      out[k] = typeof def[0] === "number" ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n <= 100000).slice(0, 12) : v.map(String).slice(0, 30);
    } else throw new Error(`Invalid value for ${k}`);
  }
  return out;
}

export async function setSetting(key: SettingKey, value: Record<string, unknown>): Promise<void> {
  const clean = sanitizeSetting(key, value);
  const current = await getSetting(key);
  const merged = { ...current, ...clean };
  await db
    .insert(settings)
    .values({ key, value: merged })
    .onConflictDoUpdate({ target: settings.key, set: { value: merged, updatedAt: new Date() } });
  cache.delete(key);
}

export function clearSettingsCache() {
  cache.clear();
}

/** Replace {placeholders} in admin-editable templates. Values must already be escaped by the caller. */
export function render(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
}
