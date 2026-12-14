import { cfg } from "@/lib/config";
import { sleep } from "@/lib/http";

export class TelegramError extends Error {
  constructor(message: string, public code = 0, public retryAfter?: number) {
    super(message);
    this.name = "TelegramError";
  }
}

export interface TgResponse {
  ok: boolean;
  result?: unknown;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number };
}

export type Transport = (method: string, body: Record<string, unknown> | FormData) => Promise<TgResponse>;

const defaultTransport: Transport = async (method, body) => {
  const token = cfg().botToken;
  if (!token) throw new TelegramError("Telegram bot token is not configured");
  const isForm = body instanceof FormData;
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: isForm ? undefined : { "content-type": "application/json" },
    body: isForm ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(isForm ? 120_000 : 20_000),
  });
  return (await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}`, error_code: res.status }))) as TgResponse;
};

let transport: Transport = defaultTransport;
/** Tests inject a fake transport; pass null to restore the real one. */
export function setTransport(t: Transport | null) {
  transport = t ?? defaultTransport;
}

async function call<T>(method: string, body: Record<string, unknown> | FormData, attempt = 0): Promise<T> {
  const r = await transport(method, body);
  if (r.ok) return r.result as T;
  if (r.error_code === 429 && attempt < 2) {
    const wait = Math.min(30, r.parameters?.retry_after ?? 1);
    await sleep(wait * 1000);
    return call<T>(method, body, attempt + 1);
  }
  throw new TelegramError(r.description ?? "Telegram API error", r.error_code ?? 0, r.parameters?.retry_after);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function tg<T = any>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  return call<T>(method, params);
}

/** Multipart upload (audio files). `file` is sent under field name `field`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function tgUpload<T = any>(method: string, params: Record<string, unknown>, field: string, file: Blob, filename: string): Promise<T> {
  const fd = new FormData();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    fd.append(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  }
  fd.append(field, file, filename);
  return call<T>(method, fd);
}

export type KbButton = {
  text: string;
  callback_data?: string;
  url?: string;
  web_app?: { url: string };
  /**
   * Bot API InlineKeyboardButton.style — "danger" (red), "success" (green) or "primary" (blue).
   * Raw passthrough; set only on the buttons the redesign marks as danger (General/Downloads label rows).
   */
  style?: "danger" | "success" | "primary";
  /**
   * Bot API InlineKeyboardButton.icon_custom_emoji_id.
   * Only works for bots that bought Fragment extra usernames / the Telegram Premium
   * owner — never set it with an invented ID. See src/bot/emoji.ts.
   */
  icon_custom_emoji_id?: string;
};
export type Keyboard = KbButton[][];

export const markup = (kb?: Keyboard) => (kb ? { reply_markup: { inline_keyboard: kb } } : {});

/** Edit ONLY the keyboard of an existing message (toggles) — never touches the text. Not treated as an error when nothing changed. */
export const editKeyboard = (chatId: number, messageId: number, kb: Keyboard) =>
  tg("editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: kb } });

export const sendMessage = (chatId: number, text: string, kb?: Keyboard, extra: Record<string, unknown> = {}) =>
  tg<{ message_id: number }>("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...markup(kb), ...extra });

export const editMessage = (chatId: number, messageId: number, text: string, kb?: Keyboard) =>
  tg("editMessageText", { chat_id: chatId, message_id: messageId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...markup(kb) });

export const answerCallback = (id: string, text?: string, alert = false) =>
  tg("answerCallbackQuery", { callback_query_id: id, ...(text ? { text: text.slice(0, 200), show_alert: alert } : {}) }).catch(() => undefined);

export const isNotModified = (e: unknown) => e instanceof TelegramError && /not modified/i.test(e.message);
