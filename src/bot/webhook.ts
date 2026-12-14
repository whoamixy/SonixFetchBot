/**
 * Telegram webhook registration + safe boot.
 *
 * Commands: the 11 / commands the bot exposes (kept in sync with bot/handlers.ts).
 * Secret-token registration is strict — Telegram's header is compared server-side.
 * ensureWebhook() is the boot-time path: it NEVER throws (boot must not fail on network issues).
 */
import { tg } from "@/bot/telegram";
import { cfg } from "@/lib/config";
import { log } from "@/lib/log";

export const BOT_COMMANDS = [
  { command: "start", description: "Open the main menu" },
  { command: "search", description: "Search for music" },
  { command: "quality", description: "Audio quality" },
  { command: "premium", description: "Premium membership" },
  { command: "donate", description: "Support the project" },
  { command: "settings", description: "Your settings" },
  { command: "help", description: "Help & support" },
  { command: "about", description: "About" },
  { command: "privacy", description: "Privacy policy" },
  { command: "terms", description: "Terms of service" },
  { command: "cancel", description: "Cancel current operation" },
];

export const WEBHOOK_ALLOWED_UPDATES = ["message", "callback_query", "pre_checkout_query", "my_chat_member"];

/** Strict shape for the webhook secret: url-safe base64-ish chars, 16–256 chars. */
const WEBHOOK_SECRET_RE = /^[A-Za-z0-9_-]{16,256}$/;

/** Registers the webhook (+ command list) with Telegram. Throws a plain Error on bad config. */
export async function registerWebhook(): Promise<string> {
  const c = cfg();
  if (!c.botToken) throw new Error("TELEGRAM_BOT_TOKEN is not set");
  if (!/^https:\/\/[^\s]+$/.test(c.appUrl) || c.appUrl.endsWith("/")) throw new Error("APP_URL must be a public https URL");
  if (!WEBHOOK_SECRET_RE.test(c.webhookSecret)) {
    throw new Error(
      `TELEGRAM_WEBHOOK_SECRET is ${c.webhookSecret ? `invalid (length ${c.webhookSecret.length}; allowed: A-Z a-z 0-9 _ - only, 16–256 chars; no spaces, quotes, "=", "+" or "/")` : "not set"}. ` +
        "Set it in Railway Variables, e.g. generate one with: openssl rand -base64 48 | tr -dc 'A-Za-z0-9_-' | head -c 32",
    );
  }
  const url = `${c.appUrl}/api/telegram/webhook`;
  await tg("setWebhook", { url, secret_token: c.webhookSecret, allowed_updates: WEBHOOK_ALLOWED_UPDATES, max_connections: 40 });
  await tg("setMyCommands", { commands: BOT_COMMANDS });
  return url;
}

/** On boot: make sure Telegram points at this deployment. Never throws. Disable with AUTO_WEBHOOK=false. */
export async function ensureWebhook(): Promise<void> {
  if (process.env.AUTO_WEBHOOK === "false") return;
  const c = cfg();
  if (!c.botToken) {
    log("warn", "bot", "Bot token not set; webhook not registered");
    return;
  }
  try {
    const want = `${c.appUrl}/api/telegram/webhook`;
    const info = await tg<{ url?: string }>("getWebhookInfo");
    if (info.url === want) {
      log("info", "bot", "Webhook already registered", { url: want });
      return;
    }
    const url = await registerWebhook();
    log("info", "bot", "Webhook registered on startup", { url });
  } catch (e) {
    log("error", "bot", "Automatic webhook registration failed", { error: e instanceof Error ? e.message : String(e) });
  }
}
