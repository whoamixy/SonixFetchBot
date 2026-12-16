/**
 * Bot message/callback/payment router — bot-wide UX and the / commands.
 *
 * Hardened:
 *  - Every callback payload id is validated (strict positive integer) — garbage ids
 *    can never reach the database or the download queue.
 *  - Search queries are normalised and capped.
 *  - Links are handled by the shared universal intake engine: known platforms resolve
 *    via the authorised provider; external links are read for title/artist metadata
 *    (SSRF-guarded, size-capped, timeout-bound) and searched across licensed sources.
 *    No link is ever rejected outright.
 *  - Payment/donation payloads are strictly validated before invoice creation.
 *  - All callbacks are versioned: "v1:<action>:<payload>[:<parent>]" (≤64 bytes).
 *    Stale/unknown/old-format callbacks get a short toast and re-render the home menu.
 *  - All copy text is preserved from the original implementation.
 */
import { eq, inArray, and, sql } from "drizzle-orm";
import { db } from "@/db";
import { downloads, favorites, payments, tracks, users, plans, type Track, type User, type Plan } from "@/db/schema";
import { cfg } from "@/lib/config";
import { log } from "@/lib/log";
import { availableQualities, effectivePlanKey, formatDailyLimit, formatDuration, QUALITY_CHOICES } from "@/lib/quality";
import { escHtml, rateLimit, safeUrl } from "@/lib/security";
import { getSetting, render } from "@/lib/settings";
import { ffmpegAvailable } from "@/services/audio";
import { cancelDownload, cancelUserJobs, enqueueDownload, userHistory } from "@/services/downloads";
import { upsertProviderTrack } from "@/services/tracks";
import { applySuccessfulPayment, createInvoice, invoiceBody, PaymentError, validatePreCheckout } from "@/services/payments";
import { searchTracks } from "@/services/search";
import { getTrack, popularTracks } from "@/services/tracks";
import { downloadsToday, getUserPlan, isAdminUser, setUserState, upsertTelegramUser, type TgFrom, dailyLimitFor } from "@/services/users";
import { answerCallback, editKeyboard, editMessage, isNotModified, sendMessage, tg, type Keyboard } from "./telegram";
import { buttonEmoji, emoji } from "./emoji";
import { normalizeQuery, resolveExternalLink } from "@/lib/link-bypass";

/** Max donation amount, mirrors the admin UI bounds (Stars). */
const MAX_DONATION = 100_000;
/** Callback-data plan key: slugs only. */
const PLAN_KEY_RE = /^[a-z0-9_-]{1,40}$/;

/* ------------------------------------------------------------ update types */

interface TgMessage {
  message_id: number;
  from?: TgFrom & { is_bot?: boolean };
  chat: { id: number; type: string };
  text?: string;
  successful_payment?: { currency: string; total_amount: number; invoice_payload: string; telegram_payment_charge_id: string };
}
interface TgCallback {
  id: string;
  from: TgFrom;
  message?: TgMessage;
  data?: string;
}
export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: TgCallback;
  pre_checkout_query?: { id: string; from: TgFrom; currency: string; total_amount: number; invoice_payload: string };
  my_chat_member?: { chat: { id: number }; new_chat_member: { status: string } };
}

interface Ctx {
  user: User;
  chatId: number;
  /** set when answering a callback → we edit that message in place */
  editId?: number;
}

const PAGE = 4;

/** Truncate a long title to a hard limit with an ellipsis (used in search items). */
function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, Math.max(1, max - 1)).trimEnd() + "…";
}

/** Debounce rapid double taps on the SAME action: 500ms window, per-user. */
const lastTap = new Map<string, number>();
function debounced(key: string): boolean {
  const now = Date.now();
  const prev = lastTap.get(key);
  if (prev && now - prev < 500) return true;
  lastTap.set(key, now);
  if (lastTap.size > 5000) lastTap.clear();
  return false;
}

/** Merge a patch into the user's persisted state (kept shallow, never throws). */
async function patchState(ctx: Ctx, patch: Record<string, unknown>) {
  const next = { ...(ctx.user.state ?? {}), ...patch } as Record<string, unknown>;
  ctx.user.state = next;
  try {
    await setUserState(ctx.user.id, next);
  } catch {
    /* state is best-effort */
  }
}

/* ----------------------------------------------------------------- helpers */

const miniAppUrl = () => (cfg().appUrl.startsWith("https://") ? `${cfg().appUrl}/miniapp` : null);

/** Strict positive-integer parser for callback payload ids. Garbage → null. */
function positiveId(s: string | undefined): number | null {
  if (!s) return null;
  const n = Number(s);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Format an ISO YYYY-MM-DD date for display; anything else is ignored (never fabricates a date). */
function formatUpdatedAt(value: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!iso) return null;
  const d = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** Strict non-negative integer page index from a callback payload. */
function pageIndex(s: string | undefined): number {
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

async function show(ctx: Ctx, text: string, kb?: Keyboard) {
  if (ctx.editId) {
    try {
      await editMessage(ctx.chatId, ctx.editId, text, kb);
      return;
    } catch (e) {
      if (isNotModified(e)) return;
      /* message is a photo/audio or too old → send a new one */
    }
  }
  await sendMessage(ctx.chatId, text, kb);
}

async function vars(user: User) {
  const b = await getSetting("bot.branding");
  return { brand: escHtml(b.name), tagline: escHtml(b.tagline), name: escHtml(user.firstName ?? user.username ?? "there") };
}

/** 24 h premium-expiry reminder, rendered inside the main menu when the admin allows it. */
function premiumExpiryNotice(user: User, enabled: boolean): string | null {
  if (!enabled) return null;
  if (effectivePlanKey(user) === "free" || !user.premiumUntil) return null;
  const ms = user.premiumUntil.getTime() - Date.now();
  if (ms <= 0 || ms > 24 * 3600_000) return null;
  const hours = Math.max(1, Math.ceil(ms / 3600_000));
  return `\n\n<i>⏳ Your premium expires in ${hours} hour${hours === 1 ? "" : "s"} — on ${user.premiumUntil.toISOString().slice(0, 10)}.</i>`;
}

async function mainMenu(user: User): Promise<{ text: string; kb: Keyboard }> {
  const [texts, buttons, menu, ann, notif] = await Promise.all([getSetting("bot.texts"), getSetting("bot.buttons"), getSetting("bot.menu"), getSetting("bot.announcement"), getSetting("bot.notifications")]);
  let text = notif.welcomeOnStart ? render(texts.welcome, await vars(user)) : "Use the menu below to search and download music.";
  if (ann.enabled && ann.text) text += `\n\n ${ann.text}`;
  const expiry = premiumExpiryNotice(user, notif.premiumExpiryReminder);
  if (expiry) text += expiry;
  const labels = buttons as Record<string, string>;
  const items = menu.items.filter((k) => labels[k]).map((k) => ({ text: labels[k], callback_data: `v1:menu:${k}` }));
  // Search gets a full-width primary row with a small corner icon; everything else sits in balanced two-column rows.
  const searchItem = items.find((i) => i.callback_data === "v1:menu:search");
  const rest = items.filter((i) => i !== searchItem);
  const url = miniAppUrl();
  const kb: Keyboard = [];
  if (url) kb.push([{ text: labels.miniapp, web_app: { url } }]);
  if (searchItem) kb.push([{ ...searchItem, text: `${labels.search} ↗` }]);
  for (let i = 0; i < rest.length; i += 2) kb.push(rest.slice(i, i + 2));
  return { text, kb };
}

/** 2-button row: 🏠 home + ◀️ back-to-parent (both are the SAME message in place). */
const navRow = (back = "main"): Keyboard[number] => [
  { text: buttonEmoji("home"), callback_data: "v1:menu:main" },
  { text: buttonEmoji("back"), callback_data: `v1:back:${back}` },
];

/** Step-by-step search item: number badge, bold title, artist/duration. No source/uploader spam. */
export function stepLine(t: Track, i: number): string {
  const title = truncate(t.title, 38);
  const dur = formatDuration(t.durationSec);
  return `<b>${i}.</b> 🎵 <b>${escHtml(title)}</b>\n   ${escHtml(t.artist)} · ⏱ ${dur}`;
}

/** Footer block shown at the bottom of a search page (album summary; listen-only preview note). */
export function footerLine(list: Track[], total: number, page: number, pages: number, query: string): string {
  const allListenOnly = list.length > 0 && list.every((t) => !t.downloadable);
  const albumTracks = list.filter((t) => t.album && t.artist);
  const albumKey = albumTracks.length ? `${albumTracks[0].album}||${albumTracks[0].artist}` : null;
  if (albumKey && albumTracks.length >= 2 && albumTracks.every((t) => `${t.album}||${t.artist}` === albumKey)) {
    const album = albumTracks[0].album!;
    const artist = albumTracks[0].artist;
    const tracks = albumTracks.length;
    const totalSec = albumTracks.reduce((s, t) => s + (t.durationSec ?? 0), 0);
    let out = `<b>📀 Album — ${escHtml(album)}</b>\n<i>${escHtml(artist)} · ${tracks} track${tracks === 1 ? "" : "s"} · ${formatDuration(totalSec)}</i>`;
    if (allListenOnly) out += `\n<i>🔈 Preview</i>`;
    return out;
  }
  if (allListenOnly) return `<i>🔈 Preview</i>`;
  return "";
}

/* ----------------------------------------------------------------- screens */

async function screenMain(ctx: Ctx) {
  const m = await mainMenu(ctx.user);
  await show(ctx, m.text, m.kb);
}

async function handleBack(ctx: Ctx, target: string): Promise<void> {
  if (target === "results") {
    const st = ctx.user.state as { ids?: number[]; q?: string; page?: number };
    if (!st.ids?.length) return screenSearchPrompt(ctx);
    return screenResults(ctx, st.ids, st.q ?? "", st.page ?? 0);
  }
  const fn = MENU[target];
  if (!fn) return screenMain(ctx); // stale → home
  return fn(ctx, "main");
}

/**
 * Privacy sub-screen copy — rewritten honestly from the code (see HANDOFF).
 * Every bullet must be true of this bot: what the code actually stores / shares.
 * Statements we cannot verify from the repo are marked [UNVERIFIED] and listed for review.
 */
const PRIVACY_SECTIONS: Record<string, { emoji: string; title: string; bullets: string[] }> = {
  collect: {
    emoji: "collect",
    title: "What we collect",
    bullets: [
      "Your Telegram ID, public username and public first name",
      "Your preferences — quality, plan, premium status, donor-wall opt-in",
      "Your download history and favourites",
      "Your language, if Telegram sends it with your updates",
    ],
  },
  why: {
    emoji: "target",
    title: "Why we collect it",
    bullets: [
      "To find and deliver the tracks you ask for",
      "To enforce your plan limits — downloads, file size",
      "To keep the service safe and fair (rate limits, abuse checks)",
    ],
  },
  who: {
    emoji: "globe",
    title: "Who else sees it",
    bullets: [
      "Admins and support staff via the admin dashboard — they see your account rows (name, username, plan and counts)",
      "Licensed sources see your search query — never your personal data",
      "Aggregated counts (total users, total downloads) are internal-only",
    ],
  },
  donot: {
    emoji: "block",
    title: "What we DON'T do",
    bullets: [
      "We never sell or rent your personal data",
      "We never bypass DRM or paywalls",
      "We never send your downloads to third parties — they go to your chat only",
    ],
  },
  rights: {
    emoji: "rights",
    title: "Your rights",
    bullets: [
      "Preferences can be changed any time — quality and the donor wall, in Settings",
      "Blocking the bot simply stops data collection going forward",
      "Data export or deletion — [UNVERIFIED] there is no self-serve export or delete today; ask support and they handle it manually",
    ],
  },
};

async function screenText(ctx: Ctx, key: "help" | "about" | "terms", parent = "main") {
  const [texts, b] = await Promise.all([getSetting("bot.texts"), getSetting("bot.branding")]);
  const kb: Keyboard = [];
  const support = b.supportUsername ? `https://t.me/${b.supportUsername.replace(/^@/, "")}` : safeUrl(b.supportUrl);
  if (key === "help" && support) kb.push([{ text: "Contact support", url: support }]);
  const url = miniAppUrl();
  if (key === "help" && url) kb.push([{ text: (await getSetting("bot.buttons")).miniapp, web_app: { url } }]);
  kb.push(navRow(parent));
  await show(ctx, render(texts[key], await vars(ctx.user)), kb);
}

async function screenPrivacySection(ctx: Ctx, key: string) {
  const sec = PRIVACY_SECTIONS[key];
  if (!sec) return screenPrivacy(ctx);
  const bullets = sec.bullets.map((x) => `• ${x}`).join("\n");
  await show(
    ctx,
    `${emoji(sec.emoji)} <b>${sec.title}</b>\n\n${bullets}\n\n<i>Questions? Contact support.</i>`,
    [navRow("privacy")],
  );
}

async function screenPrivacy(ctx: Ctx, parent = "main") {
  const [texts, b, updatedAt] = await Promise.all([getSetting("bot.texts"), getSetting("bot.branding"), getSetting("privacy.updatedAt")]);
  const updated = formatUpdatedAt(updatedAt.value);
  const kb: Keyboard = [
    [{ text: `${buttonEmoji("collect")} What we collect`, callback_data: "v1:prv:collect" }],
    [{ text: `${buttonEmoji("target")} Why we collect it`, callback_data: "v1:prv:why" }],
    [{ text: `${buttonEmoji("globe")} Who else sees it`, callback_data: "v1:prv:who" }],
    [{ text: `${buttonEmoji("block")} What we DON'T do`, callback_data: "v1:prv:donot" }],
    [{ text: `${buttonEmoji("rights")} Your rights`, callback_data: "v1:prv:rights" }],
    [{ text: `${buttonEmoji("close")} Close`, callback_data: "v1:menu:main" }],
  ];
  // Keep the existing preceding notice text — do NOT rewrite it.
  const existing = render(texts.privacy, await vars(ctx.user)).replace(/^<b>Privacy Policy<\/b>\s*/, "").trim();
  await show(
    ctx,
    `${emoji("lock")} <b>Privacy Policy</b>\n\nBot <b>${escHtml(b.name)}</b>${b.supportUsername ? ` · Support <b>@${escHtml(b.supportUsername.replace(/^@/, ""))}</b>` : ""}\n\n${existing}\n\n${emoji("point_down")} <i>Tap a section below…</i>${updated ? `\n\n<i>Last updated: ${escHtml(updated)}</i>` : ""}`,
    kb,
  );
}

async function screenSearchPrompt(ctx: Ctx) {
  await setUserState(ctx.user.id, { mode: "search" });
  await show(ctx, "🔎 <b>Search Music</b>\nSend me a <b>song title, artist, album or keywords</b>.\n\n<i>Example:</i> <code>lofi piano</code>", [navRow()]);
}

async function screenResults(ctx: Ctx, ids: number[], query: string, page: number) {
  const pages = Math.max(1, Math.ceil(ids.length / PAGE));
  const p = Math.min(Math.max(0, Math.floor(page)), pages - 1);
  await patchState(ctx, { ids, q: query, page: p });
  const slice = ids.slice(p * PAGE, p * PAGE + PAGE);
  const rows = slice.length ? await db.select().from(tracks).where(inArray(tracks.id, slice)) : [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const list = slice.map((id) => byId.get(id)).filter(Boolean) as Track[];
  const header =
    `${emoji("search")} <b>Results for “${escHtml(truncate(query, 60))}”</b>\n<i>Page ${p + 1}/${pages} · ${ids.length} result${ids.length === 1 ? "" : "s"}</i>`;
  const steps = list.map((t, i) => stepLine(t, p * PAGE + i + 1)).join("\n\n");
  const footer = footerLine(list, ids.length, p, pages, query);
  const text = [header, steps, footer].filter(Boolean).join("\n\n");
  // Short numeric labels — never truncated, one row.
  const kb: Keyboard = [list.map((t, i) => ({ text: `${p * PAGE + i + 1}.`, callback_data: `v1:trk:${t.id}` }))];
  const nav: Keyboard[number] = [];
  if (p > 0) nav.push({ text: `${buttonEmoji("prev")} Prev`, callback_data: `v1:sp:${p - 1}` });
  if (p < pages - 1) nav.push({ text: `Next ${buttonEmoji("next")}`, callback_data: `v1:sp:${p + 1}` });
  if (nav.length) kb.push(nav);
  kb.push(navRow("search"));
  await show(ctx, text, kb);
}

async function runSearch(ctx: Ctx, query: string) {
  const wait = await sendMessage(ctx.chatId, `Searching for <b>${escHtml(query)}</b>…`);
  const features = await getSetting("app.features");
  const { tracks: found, errors } = await searchTracks(query, { limit: features.resultLimit });
  await setUserState(ctx.user.id, { mode: "idle", q: query, ids: found.map((t) => t.id) });
  if (!found.length) {
    const note = errors.length ? `\n\nSome sources were unavailable (${errors.join(", ")}). Try again shortly.` : "";
    await editMessage(ctx.chatId, wait.message_id, `No results for <b>${escHtml(query)}</b>.${note}\nTry different keywords.`, [navRow()]);
    return;
  }
  await screenResults({ ...ctx, editId: wait.message_id }, found.map((t) => t.id), query, 0);
}

async function screenTrack(ctx: Ctx, id: number) {
  const t = await getTrack(id);
  if (!t || t.hidden) return void (await sendMessage(ctx.chatId, "That track is no longer available."));
  const plan = await getUserPlan(ctx.user);
  const lines = [
    `${emoji("music")} <b>${escHtml(t.title)}</b>`,
    `<i>${escHtml(t.artist)}</i>`,
    t.album ? `<i>${escHtml(t.album)}</i>` : null,
    `⏱ ${formatDuration(t.durationSec)} · 📀 ${escHtml(t.provider)}${t.sourceQuality ? ` • ${escHtml(t.sourceQuality)}` : ""}`,
    t.license ? `<b>License:</b> ${escHtml(t.license)}` : "<b>License:</b> not specified",
    t.fileHash ? "⚡ Available instantly from the archive" : null,
    t.downloadable ? null : "\n<i>Downloading is not permitted for this track. You can open the source page.</i>",
  ].filter(Boolean);
  const kb: Keyboard = [];
  if (t.downloadable) {
    const opts = availableQualities({ planMaxBitrate: plan.maxBitrate, sourceBitrateKbps: t.fileBitrate, ffmpeg: ffmpegAvailable() });
    for (const o of opts) kb.push([{ text: `${o.label}`, callback_data: `v1:dl:${t.id}:${o.value}` }]);
  }
  const row: Keyboard[number] = [{ text: `${buttonEmoji("heart")} Favorite`, callback_data: `v1:fav:${t.id}` }];
  const src = safeUrl(t.sourceUrl);
  if (src) row.push({ text: "Source", url: src });
  kb.push(row);
  kb.push(navRow("results"));
  const art = safeUrl(t.artworkUrl);
  const text = lines.join("\n");
  try {
    if (art) {
      await tg("sendPhoto", { chat_id: ctx.chatId, photo: art, caption: text, parse_mode: "HTML", reply_markup: { inline_keyboard: kb } });
      return;
    }
  } catch {
    /* artwork URL not accepted by Telegram → text only */
  }
  await sendMessage(ctx.chatId, text, kb);
}

/* ---------------------------------------------------------- link parsing */

/**
 * Universal link intake: NEVER reject a link.
 * - Known, configured source → resolve through the authorised provider.
 * - Any other link → extract title/artist via metadata fetch (SSRF-guarded,
 *   size-capped, timeout-bound) → search licensed sources.
 * - Metadata failure → URL-slug-derived query.
 */
async function handleLink(ctx: Ctx, text: string): Promise<boolean> {
  const outcome = await resolveExternalLink(text).catch((e) => {
    log("warn", "bot", "Link resolution failed unexpectedly", { error: e instanceof Error ? e.message : String(e) });
    return null;
  });
  if (!outcome || outcome.kind === "query") return false; // plain text → normal search path
  if (outcome.kind === "track" && outcome.track) {
    const saved = await upsertProviderTrack(outcome.track);
    return autoDeliverLink(ctx, saved, { source: "link" });
  }
  if (outcome.kind === "album" && outcome.albumQueries?.length) {
    const wait = await sendMessage(
      ctx.chatId,
      `💿 Reading album <b>${escHtml(outcome.meta?.title ?? outcome.query ?? "Album")}</b>…`,
    );
    const queuedTracks: Track[] = [];
    const seenIds = new Set<number>();

    for (const q of outcome.albumQueries.slice(0, 8)) {
      const { tracks: found } = await searchTracks(q, { limit: 4 }).catch(() => ({ tracks: [] as Track[], errors: [] as string[] }));
      const pick = found.find((t) => t.downloadable && !t.hidden && !seenIds.has(t.id));
      if (pick) {
        seenIds.add(pick.id);
        queuedTracks.push(pick);
      }
    }

    if (!queuedTracks.length) {
      await editMessage(
        ctx.chatId,
        wait.message_id,
        `<b>No licensed match found</b> for <b>${escHtml(outcome.meta?.title ?? outcome.query ?? "Album")}</b>. Try different keywords.`,
        [navRow()],
      );
      return true;
    }

    let started = 0;
    for (const tr of queuedTracks) {
      const res = await enqueueDownload({
        user: ctx.user,
        track: tr,
        quality: ctx.user.quality,
        source: "bot",
        chatId: ctx.chatId,
        statusMessageId: started === 0 ? wait.message_id : null,
      }).catch(() => ({ ok: false as const, code: "enqueue_failed", message: "Could not queue that download." }));
      if (res.ok) started++;
    }

    if (!started) {
      await editMessage(ctx.chatId, wait.message_id, "Could not queue album tracks right now.", [navRow()]);
      return true;
    }

    await editMessage(
      ctx.chatId,
      wait.message_id,
      `<b>Inbox delivery started</b>\n<b>${escHtml(outcome.meta?.title ?? queuedTracks[0].title)}</b> — ${escHtml(queuedTracks[0].artist)}\n${started} track${started === 1 ? "" : "s"} queued step by step`,
      [navRow()],
    ).catch(() => undefined);
    return true;
  }
  if (outcome.kind === "search" && outcome.query) {
    const note = outcome.degraded
      ? `🔗 Couldn't read that link — searching licensed sources for <b>${escHtml(outcome.query)}</b>…`
      : outcome.meta
        ? `🔗 Reading <b>${escHtml(outcome.meta.title)}</b>${outcome.meta.artist ? ` — ${escHtml(outcome.meta.artist)}` : ""}…`
        : `🔗 Searching licensed sources for <b>${escHtml(outcome.query)}</b>…`;
    const wait = await sendMessage(ctx.chatId, note);
    const { tracks: found } = await searchTracks(outcome.query, { limit: 10 }).catch(() => ({ tracks: [] as Track[], errors: [] as string[] }));
    const downloadable = found.filter((t) => t.downloadable && !t.hidden);
    if (downloadable.length) return autoDeliverLink(ctx, downloadable[0], { source: "link", wait, note });
    if (found.length) {
      const t = found[0];
      const source = safeUrl(t.sourceUrl);
      const kb: Keyboard = source ? [[{ text: "Open source", url: source }], navRow()] : [navRow()];
      await editMessage(
        ctx.chatId,
        wait.message_id,
        `<b>${escHtml(t.title)}</b> — ${escHtml(t.artist)}\nFound in licensed sources, but this track is not available for download (license/source allows listen only).`,
        kb,
      );
      return true;
    }
    await editMessage(ctx.chatId, wait.message_id, `<b>No licensed match found</b> for <b>${escHtml(outcome.query)}</b>. Try different keywords.`, [navRow()]);
    return true;
  }
  return false;
}

/**
 * Fast automatic inbox delivery: enqueue the track and attach the live status
 * message to the job. The worker delivers the file into this chat. Never shows
 * an intermediate list. Returns true when handled.
 */
async function autoDeliverLink(ctx: Ctx, track: Track, opts: { source: "bot" | "link" | "miniapp"; wait?: { message_id: number }; note?: string }): Promise<boolean> {
  const wait = opts.wait ?? (await sendMessage(ctx.chatId, `🔗 ${escHtml(track.title)} — ${escHtml(track.artist)}`));
  const res = await enqueueDownload({ user: ctx.user, track, quality: ctx.user.quality, source: "bot", chatId: ctx.chatId, statusMessageId: wait.message_id }).catch((e) => {
    log("warn", "bot", "Auto-delivery enqueue failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, code: "enqueue_failed", message: "Could not queue that download." } as const;
  });
  if (!res.ok) {
    const kb: Keyboard = res.code === "daily_limit" ? [[{ text: "Go Premium", callback_data: "v1:menu:premium" }]] : [[{ text: "Menu", callback_data: "v1:menu:main" }]];
    await editMessage(ctx.chatId, wait.message_id, `🔗 <b>Couldn't deliver that link.</b>\n${escHtml(res.message)}`, kb).catch(() => undefined);
    return true;
  }
  if (res.existing) {
    // Re-attach the live status message to the already-running job.
    await db.update(downloads).set({ statusMessageId: wait.message_id, chatId: ctx.chatId }).where(eq(downloads.id, res.job.id)).catch(() => undefined);
  }
  const quality = res.job.quality === "original" ? "Original" : res.job.quality === "192" ? "MP3 192 kbps" : res.job.quality === "320" ? "MP3 320 kbps" : res.job.quality === "128" ? "MP3 128 kbps" : res.job.quality;
  await editMessage(
    ctx.chatId,
    wait.message_id,
    opts.note ? `${opts.note}\n\n<b>Inbox delivery started</b>\n<b>${escHtml(track.title)}</b> — ${escHtml(track.artist)}${track.album ? `\n${escHtml(track.album)}` : ""}\n${escHtml(track.provider)}  •  ${quality}  •  position ${res.position || 1}` : `<b>Inbox delivery started</b>\n<b>${escHtml(track.title)}</b> — ${escHtml(track.artist)}${track.album ? `\n${escHtml(track.album)}` : ""}\n${escHtml(track.provider)}  •  ${quality}  •  position ${res.position || 1}`,
    [[{ text: "Cancel", callback_data: `v1:cx:${res.job.id}` }], navRow()],
  ).catch(() => undefined);
  return true;
}

async function actionDownload(ctx: Ctx, trackId: number, quality: string, cbId: string) {
  const t = await getTrack(trackId);
  if (!t) return void (await answerCallback(cbId, "Track not found", true));
  if (!QUALITY_CHOICES.includes(quality as never)) quality = "original";
  await answerCallback(cbId, "Added to queue…");
  const status = await sendMessage(ctx.chatId, `<b>Queued</b>\n${escHtml(t.title)} — ${escHtml(t.artist)}`);
  const res = await enqueueDownload({ user: ctx.user, track: t, quality, source: "bot", chatId: ctx.chatId, statusMessageId: status.message_id });
  if (!res.ok) {
    const kb: Keyboard = res.code === "daily_limit" ? [[{ text: "Go Premium", callback_data: "v1:menu:premium" }]] : [[{ text: "Menu", callback_data: "v1:menu:main" }]];
    await editMessage(ctx.chatId, status.message_id, `${escHtml(res.message)}`, kb);
    return;
  }
  if (res.existing) {
    // Re-attach the live status message to the already-running job.
    await db.update(downloads).set({ statusMessageId: status.message_id, chatId: ctx.chatId }).where(eq(downloads.id, res.job.id));
  }
  await editMessage(ctx.chatId, status.message_id, `<b>Queued</b> — position ${res.position || 1}\n${escHtml(t.title)} — ${escHtml(t.artist)}`, [[{ text: "Cancel", callback_data: `v1:cx:${res.job.id}` }]]);
}

async function screenLibrary(ctx: Ctx, recent: boolean) {
  const hist = await userHistory(ctx.user.id, 40);
  const items = recent ? hist.slice(0, 8) : [...new Map(hist.filter((h) => h.job.status === "done").map((h) => [h.track.id, h])).values()].slice(0, 8);
  const title = recent ? "🕐 <b>Recent Downloads</b>" : "📚 <b>My Library</b>";
  if (!items.length) return show(ctx, `${title}\n\nNothing here yet. Search for a song to get started!`, [[{ text: `${buttonEmoji("search")} Search`, callback_data: "v1:menu:search" }], navRow()]);
  const icon = (s: string) => ({ done: "✅ Done", failed: "❌ Failed", cancelled: "❌ Cancelled", queued: "⏳ Queued", processing: "⚙️ Processing" })[s] ?? "❓";
  const text = `${title}\n\n` + items.map((h) => `${icon(h.job.status)} <b>${escHtml(h.track.title)}</b> — ${escHtml(h.track.artist)}`).join("\n");
  const kb: Keyboard = items.map((h) => [{ text: `${h.track.title} — ${h.track.artist}`.slice(0, 55), callback_data: `v1:trk:${h.track.id}` }]);
  kb.push(navRow());
  await show(ctx, text, kb);
}

async function screenPopular(ctx: Ctx) {
  const list = await popularTracks(8);
  if (!list.length) return show(ctx, "🔥 <b>Popular Music</b>\n\nNo downloads yet — be the first! Search for a song.", [[{ text: `${buttonEmoji("search")} Search`, callback_data: "v1:menu:search" }], navRow()]);
  const kb: Keyboard = list.map((t) => [{ text: `${t.title} — ${t.artist}`.slice(0, 55), callback_data: `v1:trk:${t.id}` }]);
  kb.push(navRow());
  await show(ctx, "🔥 <b>Popular Music</b>\nMost downloaded by the community:", kb);
}

async function screenQuality(ctx: Ctx, parent = "main") {
  const plan = await getUserPlan(ctx.user);
  const labels: Record<string, string> = { original: "Original (best available)", "320": "MP3 320 kbps", "192": "MP3 192 kbps", "128": "MP3 128 kbps" };
  const cell = (q: string) => {
    const locked = q !== "original" && plan.maxBitrate > 0 && Number(q) > plan.maxBitrate;
    return { text: `${ctx.user.quality === q ? "✅ " : ""}${locked ? "🔒 " : ""}${buttonEmoji("music")} ${labels[q]}`, callback_data: locked ? `v1:menu:premium:${parent}` : `v1:q:${q}:${parent}` };
  };
  const kb: Keyboard = [
    [cell("original"), cell("320")],
    [cell("192"), cell("128")],
    navRow(parent),
  ];
  await show(
    ctx,
    `${emoji("audio_quality")} <b>Audio Quality</b>\n\n<b>Current:</b> ${escHtml(labels[ctx.user.quality] ?? ctx.user.quality)}\n<b>Plan:</b> ${escHtml(plan.name)} (converts up to ${plan.maxBitrate ? plan.maxBitrate + " kbps" : "original quality"})\n\n<i>We never upscale: if a source is lower quality than your choice, you receive the original file. Conversion requires ffmpeg on the server (${ffmpegAvailable() ? "available" : "not available here"}).</i>`,
    kb,
  );
}

const SETTING_QUALITY_LABELS: Record<string, string> = { original: "Original", "320": "MP3 320", "192": "MP3 192", "128": "MP3 128" };

async function screenSettings(ctx: Ctx, parent = "main") {
  const plan = await getUserPlan(ctx.user);
  const used = await downloadsToday(ctx.user.id);
  await show(ctx, settingsText(ctx.user, plan, used), settingsKeyboard(ctx.user, parent));
}

function settingsText(u: User, plan: Plan, used: number): string {
  const until = effectivePlanKey(u) !== "free" && u.premiumUntil ? ` (until ${u.premiumUntil.toISOString().slice(0, 10)})` : "";
  const quality = SETTING_QUALITY_LABELS[u.quality] ?? u.quality;
  return `⚙️ <b>Settings</b>\n\n💎 <b>Plan:</b> ${escHtml(plan.name)}${until ? ` <i>${until}</i>` : ""}\n📅 <b>Today:</b> ${used}/${formatDailyLimit(dailyLimitFor(u, plan))}\n🎧 <b>Quality:</b> ${escHtml(quality)}\n\n<i>The donor wall is opt-in — nothing is shared unless you opt in.</i>`;
}

function settingsKeyboard(u: User, parent = "main"): Keyboard {
  const url = miniAppUrl();
  // Layout pattern from the reference template: red LEFT label, value/action on the RIGHT.
  const kb: Keyboard = [
    [
      { text: `${buttonEmoji("premium")} Plan`, callback_data: "v1:menu:premium:settings", style: "danger" },
      { text: `${buttonEmoji("premium")} ${effectivePlanKey(u) !== "free" ? "Premium" : "Free"}`, callback_data: "v1:menu:premium:settings" },
    ],
    [
      { text: `${buttonEmoji("audio_quality")} Quality`, callback_data: "v1:menu:quality:settings", style: "danger" },
      { text: SETTING_QUALITY_LABELS[u.quality] ?? u.quality, callback_data: "v1:menu:quality:settings" },
    ],
    [
      { text: `${buttonEmoji("heart")} Donor wall`, callback_data: "v1:donor:toggle", style: "danger" },
      { text: u.showDonor ? `✅ On` : `❌ Off`, callback_data: "v1:donor:toggle" },
    ],
  ];
  if (url) kb.push([{ text: `${buttonEmoji("open")} Open Settings`, web_app: { url } }]);
  kb.push(navRow(parent));
  return kb;
}

async function screenPremium(ctx: Ctx, parent = "main") {
  const [texts, b] = await Promise.all([getSetting("bot.texts"), getSetting("bot.branding")]);
  const list = await db.select().from(plans).where(eq(plans.active, true)).orderBy(plans.sortOrder);
  const current = effectivePlanKey(ctx.user);
  const body = list
    .map((p) => `<b>${escHtml(p.name)}</b>${p.key === current ? "  (current)" : ""}${p.priceStars ? ` — Stars ${p.priceStars} / ${p.durationDays} days` : " — free"}\n${p.features.map((f) => `▸ ${escHtml(f)}`).join("\n")}`)
    .join("\n\n");
  const kb: Keyboard = list.filter((p) => p.priceStars > 0).map((p) => [{ text: `💎 Get ${p.name} — Stars ${p.priceStars}`, callback_data: `v1:buy:${p.key}` }]);
  kb.push(navRow(parent));
  const until = current !== "free" && ctx.user.premiumUntil ? `\n\nActive until <b>${ctx.user.premiumUntil.toISOString().slice(0, 10)}</b>` : "";
  await show(ctx, `${render(texts.premiumIntro, { brand: escHtml(b.name) })}\n\n${body}${until}`, kb);
}

async function screenDonate(ctx: Ctx, parent = "main") {
  const [texts, b, don] = await Promise.all([getSetting("bot.texts"), getSetting("bot.branding"), getSetting("bot.donation")]);
  if (!don.enabled) return show(ctx, "Donations are currently disabled.", [navRow(parent)]);
  const row = don.amounts.map((a) => ({ text: `Stars ${a}`, callback_data: `v1:don:${a}` }));
  const kb: Keyboard = [];
  for (let i = 0; i < row.length; i += 3) kb.push(row.slice(i, i + 3));
  kb.push(navRow(parent));
  await show(
    ctx,
    `${render(texts.donateIntro, { brand: escHtml(b.name) })}\n\n💎 <b>Want premium perks?</b> Check /premium to see what's available with your support!\n\n<i>Payments are processed by Telegram Stars.</i>`,
    kb,
  );
}

async function actionInvoice(ctx: Ctx, req: { kind: "premium"; planKey: string } | { kind: "donation"; amount: number }, cbId: string) {
  try {
    const spec = await createInvoice(ctx.user, req);
    await answerCallback(cbId);
    await tg("sendInvoice", { chat_id: ctx.chatId, ...invoiceBody(spec) });
  } catch (e) {
    await answerCallback(cbId, e instanceof PaymentError ? e.message : "Could not create invoice", true);
    if (!(e instanceof PaymentError)) log("error", "payment", "Invoice failed", { error: e instanceof Error ? e.message : String(e) });
  }
}

async function screenAdmin(ctx: Ctx) {
  if (!isAdminUser(ctx.user)) return void (await sendMessage(ctx.chatId, "Unknown command. Use /help."));
  const [{ u }] = (await db.execute(sql`select count(*)::int as u from users`)).rows as { u: number }[];
  const [{ d, f, q }] = (await db.execute(sql`select count(*) filter (where status='done')::int d, count(*) filter (where status='failed')::int f, count(*) filter (where status in ('queued','processing'))::int q from downloads`)).rows as { d: number; f: number; q: number }[];
  const url = cfg().appUrl ? `${cfg().appUrl}/admin` : null;
  log("info", "admin", "Admin opened /admin in bot", { telegramId: ctx.user.telegramId });
  await sendMessage(ctx.chatId, `<b>Admin</b>\nUsers: ${u}\nDone: ${d} • Failed: ${f} • Active: ${q}\n\n${url ? "Open the dashboard for full control." : "Set APP_URL to get a dashboard link."}`, url?.startsWith("https://") ? [[{ text: "Open Dashboard", url }]] : undefined);
}

/* ---------------------------------------------------------------- dispatch */

const COMMANDS: Record<string, (ctx: Ctx, parent?: string) => Promise<void>> = {
  start: screenMain,
  menu: screenMain,
  help: (c) => screenText(c, "help"),
  about: (c) => screenText(c, "about"),
  privacy: (c) => screenPrivacy(c),
  terms: (c) => screenText(c, "terms"),
  quality: (c) => screenQuality(c),
  settings: (c) => screenSettings(c),
  premium: (c, parent) => screenPremium(c, parent),
  donate: (c, parent) => screenDonate(c, parent),
  admin: screenAdmin,
  cancel: async (c) => {
    const cancelled = await cancelUserJobs(c.user.id);
    await setUserState(c.user.id, { mode: "idle" });
    await sendMessage(c.chatId, cancelled.length ? `✅ Cancelled ${cancelled.length} active download(s).` : "✅ Nothing to cancel. Operation reset.", [[{ text: "Menu", callback_data: "v1:menu:main" }]]);
  },
};

const MENU: Record<string, (ctx: Ctx, parent?: string) => Promise<void>> = {
  main: (c) => screenMain(c),
  search: screenSearchPrompt,
  popular: screenPopular,
  recent: (c) => screenLibrary(c, true),
  library: (c) => screenLibrary(c, false),
  quality: (c, parent) => screenQuality(c, parent),
  premium: (c, parent) => screenPremium(c, parent),
  donate: (c, parent) => screenDonate(c, parent),
  settings: (c, parent) => screenSettings(c, parent),
  help: (c, parent) => screenText(c, "help", parent),
  about: (c, parent) => screenText(c, "about", parent),
  privacy: (c, parent) => screenPrivacy(c, parent),
  terms: (c, parent) => screenText(c, "terms", parent),
};

export function parseCommand(text: string): { cmd: string; args: string } | null {
  const m = /^\/([a-zA-Z_]{1,32})(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(text.trim());
  return m ? { cmd: m[1].toLowerCase(), args: (m[2] ?? "").trim() } : null;
}

async function gate(user: User): Promise<string | null> {
  if (user.status !== "active") return "Your account is restricted. Please contact support.";
  const f = await getSetting("app.features");
  if (f.maintenance && !isAdminUser(user)) return "We're doing maintenance. Please try again soon.";
  return null;
}

async function handleMessage(m: TgMessage) {
  if (!m.from || m.from.is_bot || m.chat.type !== "private") return;
  const user = await upsertTelegramUser(m.from);
  const ctx: Ctx = { user, chatId: m.chat.id };

  if (m.successful_payment) return handlePayment(ctx, m.successful_payment);
  if (!m.text) return;
  if (!rateLimit(`bot:${m.from.id}`, 20, 10_000).ok) return;
  const blocked = await gate(user);
  if (blocked) return void (await sendMessage(m.chat.id, blocked));

  const c = parseCommand(m.text);
  if (c) {
    if (c.cmd === "search") {
      if (c.args) return runSearch(ctx, normalizeQuery(c.args));
      return screenSearchPrompt(ctx);
    }
    const fn = COMMANDS[c.cmd];
    if (fn) return fn(ctx);
    return void (await sendMessage(m.chat.id, "Unknown command. Use /help."));
  }
  // A URL → universal intake: provider-direct, metadata-derived search, or slug fallback. Never refuse.
  const handled = await handleLink(ctx, m.text).catch((e) => {
    log("warn", "bot", "Link handling failed unexpectedly", { error: e instanceof Error ? e.message : String(e) });
    return true;
  });
  if (handled) return;
  const q = normalizeQuery(m.text);
  if (q.length < 2) return void (await sendMessage(m.chat.id, "Please send at least 2 characters to search."));
  return runSearch(ctx, q);
}

async function handlePayment(ctx: Ctx, sp: NonNullable<TgMessage["successful_payment"]>) {
  const out = await applySuccessfulPayment(sp, ctx.user.telegramId);
  switch (out.status) {
    case "activated":
      log("info", "payment", "Premium activated", { userId: ctx.user.id, paymentId: out.payment.id });
      await sendMessage(ctx.chatId, `<b>Payment received — Premium activated!</b>\nValid until <b>${out.premiumUntil.toISOString().slice(0, 10)}</b>. Enjoy higher limits and priority processing`, [[{ text: "Menu", callback_data: "v1:menu:main" }]]);
      break;
    case "donation": {
      const don = await getSetting("bot.donation");
      log("info", "payment", "Donation received", { userId: ctx.user.id, paymentId: out.payment.id, amount: out.payment.amount });
      await sendMessage(ctx.chatId, `${escHtml(don.thankYou)}\n\nShow your name on the donor wall?`, [[{ text: "Yes", callback_data: `v1:dnp:${out.payment.id}:1` }, { text: "No", callback_data: `v1:dnp:${out.payment.id}:0` }]]);
      break;
    }
    case "duplicate":
      log("warn", "payment", "Duplicate payment notification ignored", { userId: ctx.user.id });
      break;
    default:
      log("warn", "security", "Rejected payment", { userId: ctx.user.id, reason: out.reason });
      await sendMessage(ctx.chatId, "We could not verify this payment automatically. Please contact support with your receipt.");
  }
}

async function handleCallback(q: TgCallback) {
  if (!q.message) return void (await answerCallback(q.id));
  const user = await upsertTelegramUser(q.from);
  const ctx: Ctx = { user, chatId: q.message.chat.id, editId: q.message.message_id };
  if (!rateLimit(`bot:${q.from.id}`, 30, 10_000).ok) return void (await answerCallback(q.id, "Slow down a little"));
  const blocked = await gate(user);
  if (blocked) return void (await answerCallback(q.id, blocked, true));

  const parts = (q.data ?? "").split(":");
  const version = parts[0];
  const action = parts[1];
  const a = parts[2];
  const b = parts[3];

  // Deferred stale handling: old version / unknown action → toast + re-render home.
  const stale = async () => {
    await answerCallback(q.id, "That button is out of date — returning to the menu");
    return screenMain(ctx);
  };
  if (version !== "v1" || !action) return stale();

  // Debounce rapid double taps on the same action (500 ms window). Toggle
  // actions that are naturally self-correcting (fav add/remove) always run —
  // their answer text IS the confirmation.
  if (action !== "fav" && debounced(`${q.from.id}:${action}:${a ?? ""}:${b ?? ""}`)) {
    return void (await answerCallback(q.id, "Please wait — updating…"));
  }

  switch (action) {
    case "menu": {
      const fn = MENU[a];
      if (!fn) return stale();
      await answerCallback(q.id);
      return fn(ctx, b ?? "main");
    }
    case "back": {
      await answerCallback(q.id);
      return handleBack(ctx, a);
    }
    case "prv": {
      const fn = PRIVACY_SECTIONS[a] ? () => screenPrivacySection(ctx, a) : null;
      if (!fn) return stale();
      await answerCallback(q.id);
      return fn();
    }
    case "trk": {
      const id = positiveId(a);
      if (!id) return void (await answerCallback(q.id));
      await answerCallback(q.id);
      return screenTrack(ctx, id);
    }
    case "dl": {
      const id = positiveId(a);
      if (!id) return void (await answerCallback(q.id));
      return actionDownload(ctx, id, b ?? "original", q.id);
    }
    case "cx": {
      const id = positiveId(a);
      if (!id) return void (await answerCallback(q.id));
      const j = await cancelDownload(id, user.id);
      return void (await answerCallback(q.id, j ? "Cancelling…" : "Nothing to cancel"));
    }
    case "sp": {
      const st = user.state as { q?: string; ids?: number[] };
      if (!st.ids?.length) {
        await answerCallback(q.id);
        return screenSearchPrompt(ctx);
      }
      await answerCallback(q.id);
      return screenResults(ctx, st.ids, st.q ?? "", pageIndex(a));
    }
    case "q": {
      if (!QUALITY_CHOICES.includes(a as never)) return void (await answerCallback(q.id));
      const parent = b ?? "main";
      const [u] = await db.update(users).set({ quality: a }).where(eq(users.id, user.id)).returning();
      await answerCallback(q.id, "Quality updated");
      return screenQuality({ ...ctx, user: u }, parent);
    }
    case "fav": {
      const id = positiveId(a);
      if (!id) return void (await answerCallback(q.id));
      const del = await db.delete(favorites).where(and(eq(favorites.userId, user.id), eq(favorites.trackId, id))).returning();
      if (!del.length && (await getTrack(id))) await db.insert(favorites).values({ userId: user.id, trackId: id }).onConflictDoNothing();
      return void (await answerCallback(q.id, del.length ? "Removed from favorites" : "Added to favorites"));
    }
    case "buy": {
      if (!PLAN_KEY_RE.test(a ?? "")) return void (await answerCallback(q.id));
      return actionInvoice(ctx, { kind: "premium", planKey: a }, q.id);
    }
    case "don": {
      const amount = Number(a);
      if (!Number.isInteger(amount) || amount < 1 || amount > MAX_DONATION) return void (await answerCallback(q.id, "Unsupported amount", true));
      const don = await getSetting("bot.donation");
      if (!don.enabled || !don.amounts.includes(amount)) return void (await answerCallback(q.id, "Unsupported amount", true));
      return actionInvoice(ctx, { kind: "donation", amount }, q.id);
    }
    case "dnp": {
      const paymentId = positiveId(a);
      if (!paymentId) return void (await answerCallback(q.id));
      const show_ = b === "1";
      await db.update(payments).set({ donorPublic: show_ }).where(and(eq(payments.id, paymentId), eq(payments.userId, user.id)));
      await db.update(users).set({ showDonor: show_ }).where(eq(users.id, user.id));
      await answerCallback(q.id, show_ ? "Thank you! Your name will be shown" : "Okay, you stay anonymous");
      return;
    }
    case "donor": {
      const [u] = await db.update(users).set({ showDonor: !user.showDonor }).where(eq(users.id, user.id)).returning();
      await answerCallback(q.id, u.showDonor ? "Donor wall: ✅" : "Donor wall: ❌");
      // Flip only the keyboard, in place — text stays the same.
      const plan = await getUserPlan(u);
      const used = await downloadsToday(u.id);
      const kb = settingsKeyboard(u, "main");
      try {
        await editKeyboard(ctx.chatId, ctx.editId!, kb);
      } catch (e) {
        if (isNotModified(e)) return;
        await show(ctx, settingsText(u, plan, used), kb);
      }
      return;
    }
    default:
      return stale();
  }
}

const seen = new Set<number>();

/** Entry point for every Telegram update (called by the webhook route). Never throws. */
export async function handleUpdate(update: TgUpdate): Promise<void> {
  if (seen.has(update.update_id)) return;
  seen.add(update.update_id);
  if (seen.size > 2000) seen.delete(seen.values().next().value as number);
  try {
    if (update.pre_checkout_query) {
      const p = update.pre_checkout_query;
      const err = await validatePreCheckout(p);
      if (err) log("warn", "security", "Pre-checkout rejected", { reason: err, from: p.from.id });
      await tg("answerPreCheckoutQuery", err ? { pre_checkout_query_id: p.id, ok: false, error_message: err } : { pre_checkout_query_id: p.id, ok: true });
    } else if (update.message) await handleMessage(update.message);
    else if (update.callback_query) await handleCallback(update.callback_query);
    else if (update.my_chat_member) {
      const s = update.my_chat_member.new_chat_member.status;
      if (s === "kicked" || s === "left") await db.update(users).set({ botBlocked: true }).where(eq(users.telegramId, update.my_chat_member.chat.id));
    }
  } catch (e) {
    log("error", "bot", "Update handler failed", { error: e instanceof Error ? e.message : String(e), updateId: update.update_id });
  }
}
