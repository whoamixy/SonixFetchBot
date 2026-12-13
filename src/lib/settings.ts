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
    accent: "#8b5cf6",
  },
  "bot.texts": {
    welcome:
      "🎧 <b>Welcome to {brand}, {name}!</b>\n\nSearch and download music that is <b>public-domain, Creative-Commons or otherwise openly licensed</b>. Use the menu below or just send a song title.",
    help:
      "🆘 <b>Help & Support</b>\n\n• Send any song title, artist or album to search.\n• Pick a track, choose quality and tap Download.\n• /quality — change audio quality\n• /premium — higher limits & priority\n• /cancel — cancel the current operation\n• /privacy and /terms — policies\n\nOnly tracks whose license allows downloading are offered for download.",
    about:
      "ℹ️ <b>{brand}</b>\n{tagline}\n\nTracks come from authorised catalogues (Creative Commons / public domain). We never bypass DRM or paywalls.",
    privacy:
      "🔒 <b>Privacy Policy</b>\n\nWe store your Telegram ID, public profile name, preferences, and download history to provide the service and enforce limits. We do not sell data. Contact support to request deletion.",
    terms:
      "📜 <b>Terms of Service</b>\n\nYou may only download content that is openly licensed. Respect each track's license (attribution is included in the caption). Abuse may result in restriction.",
    premiumIntro: "💎 <b>Premium Membership</b>\nUnlock higher daily limits, bigger files, original quality and priority processing.",
    donateIntro: "❤️ <b>Support {brand}</b>\nDonations keep the servers running. Choose an amount in Telegram Stars.",
    supportInfo: "Need help? Contact our support team.",
  },
  "bot.buttons": {
    search: "🔎 Search Music",
    popular: "🔥 Popular Music",
    recent: "🕘 Recent Downloads",
    library: "📚 My Library",
    quality: "🎚 Audio Quality",
    premium: "💎 Premium Membership",
    donate: "❤️ Donate",
    settings: "⚙️ Settings",
    help: "🆘 Help & Support",
    about: "ℹ️ About",
    miniapp: "🎵 Open Mini App",
    back: "⬅️ Back",
    menu: "🏠 Main Menu",
  },
  "bot.menu": {
    items: ["search", "popular", "recent", "library", "quality", "premium", "donate", "settings", "help", "about"] as string[],
  },
  "bot.announcement": { enabled: false, text: "" },
  "bot.notifications": { premiumExpiryReminder: true, welcomeOnStart: true },
  "bot.donation": { enabled: true, amounts: [25, 50, 100, 250, 500] as number[], thankYou: "Thank you for supporting us! 💜" },
  "app.features": { allowWebGuest: true, maintenance: false, resultLimit: 15 },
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
