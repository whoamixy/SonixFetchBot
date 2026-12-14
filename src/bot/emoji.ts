/**
 * Emoji registry (§3 of the redesign).
 *
 * Header/body emojis render as Telegram animated custom emoji via
 * <tg-emoji emoji-id="...">fallback</tg-emoji> in HTML mode. Buttons cannot
 * embed <tg-emoji>, so button labels stay plain Unicode (and keep their
 * icon as a text glyph — `icon_custom_emoji_id` on buttons is only usable
 * by bots that bought Fragment extra usernames or for the Telegram Premium
 * owner, so it is not used here).
 *
 * How to fill in real IDs:
 *  1. Send an animated emoji (or a message using one) to any helper bot.
 *  2. Call getChat with that bot... simpler: open the emoji pack's link in
 *     t.me and read the emoji-id from the message entities JSON, or use
 *     getCustomEmojiStickers for an emoji pack.
 *  3. Paste the ID into src/bot/emoji-registry.json under that name.
 * Until an ID is provided the plain Unicode fallback is rendered instead —
 * this never crashes and never throws.
 *
 * Do NOT invent emoji IDs.
 */
import registry from "./emoji-registry.json";

type Entry = { custom_emoji_id: string; unicode_fallback: string };
const emojiMap: Record<string, Entry> = registry as Record<string, Entry>;

/** Text-mode emoji. Returns <tg-emoji> when an ID is configured, otherwise the Unicode fallback. Unknown name returns the raw name (never throws). */
export function emoji(name: string): string {
  const e = emojiMap[name];
  if (!e) return name;
  if (!e.custom_emoji_id) return e.unicode_fallback;
  return `<tg-emoji emoji-id="${e.custom_emoji_id}">${e.unicode_fallback}</tg-emoji>`;
}

/** Buttons / plain-text labels: Unicode fallback only (buttons cannot embed <tg-emoji>). */
export function buttonEmoji(name: string): string {
  const e = emojiMap[name];
  if (!e) return name;
  return e.unicode_fallback;
}

/** All registered names — used by tests/handoff. */
export function emojiNames(): string[] {
  return Object.keys(emojiMap);
}
