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
      "👋 <b>Hi {name}!</b> Welcome to <b>{brand}</b> 🎧\n\n🎵 Find and download <b>open-licensed music</b> — public-domain, Creative Commons or otherwise openly licensed.\n\n❗ <b>How It Works</b>\n• <b>Search:</b> Send a song title, artist or album — or tap Search below.\n• <b>Pick &amp; Download:</b> Choose a track, pick a quality and download it.\n\n⚡ <b>Fast</b>\n<i>Licensed downloads, delivered in seconds.</i>\n\n❓ <b>Need Help?</b> 👇\n<i>Check the buttons below or tap Help for a quick guide.</i>",
    help:
      "🔧 <b>How to Use the Bot</b>\n\n🔎 <b>Search for Music</b>\nSend a song title, artist or album you want to download — or tap Search below.\n\n🎧 <b>Choose Quality</b>\nAfter picking a track, choose Original or MP3 320/192/128 kbps. The bot never up-scales a low-quality source.\n\n💎 <b>Premium</b>\nCheck /premium for higher daily limits, bigger files and priority processing.\n\n⚙️ <b>Other Commands</b>\n/quality — change audio quality\n/premium — Premium plans\n/settings — your plan &amp; limits\n/cancel — stop active downloads\n/help — this message\n/terms and /privacy — policies\n\nOnly tracks whose license allows downloading are offered.",
    about:
      "ℹ️ <b>{brand}</b>\n{tagline}\n\nTracks come from authorised catalogues (Creative Commons / public domain). We never bypass DRM or paywalls.",
    privacy:
      "<b>Privacy Policy</b>\n\nWe store your Telegram ID, public profile name, preferences, and download history to provide the service and enforce limits. We do not sell data. Contact support to request deletion.",
    terms:
      "<b>Terms of Service</b>\n\nYou may only download content that is openly licensed. Respect each track's license (attribution is included in the caption). Abuse may result in restriction.",
    premiumIntro: "💎 <b>Premium Membership</b>\nUnlock higher daily limits, bigger files, original quality and priority processing.",
    donateIntro: "❤️ <b>Support {brand}</b>\nIf you like using this bot, donations help keep the servers running. Choose an amount in Telegram Stars.",
    supportInfo: "❓ Need help? Contact our support team.",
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
  "bot.donation": { enabled: true, amounts: [25, 50, 100, 250, 500] as number[], thankYou: "Thank you for supporting us!" },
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
