import crypto from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { downloads, favorites, plans, tracks, users, type User } from "@/db/schema";
import { sendMessage, tg } from "@/bot/telegram";
import { ApiError, v, type RouteDef } from "@/lib/api";
import { cfg } from "@/lib/config";
import { availableQualities, effectivePlanKey, QUALITY_CHOICES } from "@/lib/quality";
import { clientIp, rateLimit, signToken, verifyInitData, verifyToken } from "@/lib/security";
import { getSetting } from "@/lib/settings";
import { ffmpegAvailable } from "@/services/audio";
import { cancelDownload, enqueueDownload, getJob, queuePosition, userHistory } from "@/services/downloads";
import { createInvoice, invoiceBody, PaymentError } from "@/services/payments";
import { searchTracks } from "@/services/search";
import { ensureSeed } from "@/services/seed";
import { getStorage } from "@/services/storage";
import { getTrack, popularTracks, publicTrack, recentTracks } from "@/services/tracks";
import { dailyLimitFor, downloadsToday, getUser, getUserPlan, isAdminUser, upsertTelegramUser } from "@/services/users";
import { prepareDeliverable, sendTrackToChat } from "@/worker/processor";
import { serveFile } from "./files";

type Auth = { user: User } | null;

/** Bearer token (header) or ?token= (for <audio>/<a download>, which cannot send headers). */
export async function authenticateMini(req: Request, route: RouteDef<Auth>): Promise<Auth> {
  if (route.public) return null;
  const header = req.headers.get("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7) : new URL(req.url).searchParams.get("token");
  const payload = verifyToken<{ uid: number; k: string }>(token);
  if (!payload || payload.k !== "mini") throw new ApiError(401, "Please sign in again", "unauthorized");
  const user = await getUser(payload.uid);
  if (!user) throw new ApiError(401, "Account not found", "unauthorized");
  if (!rateLimit(`mini:${user.id}`, 120, 60_000).ok) throw new ApiError(429, "Too many requests", "rate_limited");
  return { user };
}

const U = (a: Auth) => a!.user;

function profile(u: User, planName: string, used: number, limit: number) {
  return {
    id: u.id,
    name: u.firstName ?? u.username ?? "Listener",
    username: u.username,
    isGuest: u.isGuest,
    plan: effectivePlanKey(u),
    planName,
    premiumUntil: u.premiumUntil,
    quality: u.quality,
    status: u.status,
    isAdmin: isAdminUser(u),
    usedToday: used,
    dailyLimit: limit,
    showDonor: u.showDonor,
    canReceiveInTelegram: !u.isGuest && u.telegramId > 0,
  };
}

/**
 * Gate for entry and for actions that matter. Admins always pass; everyone else
 * is blocked by an admin restriction or by maintenance mode (both admin-controlled).
 * Mirrors the bot's gate() so the dashboard and the app agree.
 */
async function enforceLaunch(u: User) {
  if (u.status !== "active") throw new ApiError(403, "Your account is restricted. Please contact support.", "restricted");
  const feat = await getSetting("app.features");
  if (feat.maintenance && !isAdminUser(u)) throw new ApiError(503, "We're doing maintenance. Please try again soon.", "maintenance_mode");
}

async function me(u: User) {
  const plan = await getUserPlan(u);
  return profile(u, plan.name, await downloadsToday(u.id), dailyLimitFor(u, plan));
}

function jobView(j: typeof downloads.$inferSelect, t: typeof tracks.$inferSelect, token?: string) {
  return {
    id: j.id,
    status: j.status,
    stage: j.stage,
    progress: j.progress,
    quality: j.quality,
    error: j.error,
    createdAt: j.createdAt,
    completedAt: j.completedAt,
    bytes: j.bytes,
    bitrate: j.resultBitrate,
    track: publicTrack(t),
    ...(token && j.status === "done" ? { fileUrl: `/api/miniapp/file/${j.id}?token=${encodeURIComponent(token)}` } : {}),
  };
}

const tokenOf = (req: Request) => {
  const h = req.headers.get("authorization");
  return h?.startsWith("Bearer ") ? h.slice(7) : new URL(req.url).searchParams.get("token") ?? undefined;
};

function playUrl(t: typeof tracks.$inferSelect, token: string | undefined) {
  if (t.fileHash && token) return `/api/miniapp/stream/${t.id}?token=${encodeURIComponent(token)}`;
  return t.previewUrl ?? null;
}

export const miniRoutes: RouteDef<Auth>[] = [
  {
    method: "POST",
    pattern: "auth",
    public: true,
    handler: async ({ req, body }) => {
      const ip = clientIp(req);
      if (!rateLimit(`miniauth:${ip}`, 30, 60_000).ok) throw new ApiError(429, "Too many attempts", "rate_limited");
      await ensureSeed();
      const b = await body();
      if (typeof b.initData === "string" && b.initData) {
        const ver = verifyInitData(b.initData, cfg().botToken);
        if (!ver) throw new ApiError(401, "Telegram signature check failed", "bad_signature");
        const user = await upsertTelegramUser(ver.user);
        await enforceLaunch(user);
        return { token: signToken({ uid: user.id, k: "mini" }, 12 * 3600), user: await me(user), mode: "telegram" };
      }
      // Browser guest mode (admin-switchable). Guests get Free plan limits and a signed device token.
      const feat = await getSetting("app.features");
      if (!feat.allowWebGuest) throw new ApiError(403, "Please open this app from Telegram", "telegram_required");
      const prev = typeof b.guestToken === "string" ? verifyToken<{ uid: number; k: string }>(b.guestToken) : null;
      let user = prev && prev.k === "mini" ? await getUser(prev.uid) : null;
      if (user && !user.isGuest) user = null;
      if (!user) {
        if (!rateLimit(`guestnew:${ip}`, 5, 3600_000).ok) throw new ApiError(429, "Too many new guest sessions", "rate_limited");
        const fakeId = -(crypto.randomInt(1, 2 ** 40));
        const [row] = await db.insert(users).values({ telegramId: fakeId, firstName: "Guest", isGuest: true }).returning();
        user = row;
      }
      await enforceLaunch(user);
      return { token: signToken({ uid: user.id, k: "mini" }, 30 * 86400), user: await me(user), mode: "guest" };
    },
  },
  {
    method: "GET",
    pattern: "config",
    public: true,
    handler: async () => {
      const [b, don, texts, feat, ann, priv] = await Promise.all([getSetting("bot.branding"), getSetting("bot.donation"), getSetting("bot.texts"), getSetting("app.features"), getSetting("bot.announcement"), getSetting("privacy.updatedAt")]);
      const list = await db.select().from(plans).where(eq(plans.active, true)).orderBy(plans.sortOrder);
      return {
        brand: { name: b.name, tagline: b.tagline, accent: b.accent, supportUsername: b.supportUsername.replace(/^@/, ""), supportUrl: b.supportUrl },
        announcement: { enabled: ann.enabled, text: ann.text },
        privacy: { updatedAt: priv.value },
        donation: { enabled: don.enabled, amounts: don.amounts, thankYou: don.thankYou },
        texts: { about: texts.about, support: texts.supportInfo, privacy: texts.privacy, terms: texts.terms },
        maintenance: feat.maintenance,
        botUsername: cfg().botUsername || null,
        plans: list.map((p) => ({ key: p.key, name: p.name, description: p.description, priceStars: p.priceStars, durationDays: p.durationDays, features: p.features, dailyLimit: p.dailyLimit, maxFileMb: p.maxFileMb })),
        ffmpeg: ffmpegAvailable(),
      };
    },
  },
  { method: "GET", pattern: "me", handler: async (_c, a) => me(U(a)) },
  {
    method: "PATCH",
    pattern: "me",
    handler: async ({ body }, a) => {
      const b = await body();
      const set: Partial<typeof users.$inferInsert> = {};
      if (b.quality !== undefined) {
        const q = v.oneOf(b.quality, "quality", QUALITY_CHOICES);
        const plan = await getUserPlan(U(a));
        if (q !== "original" && plan.maxBitrate > 0 && Number(q) > plan.maxBitrate) throw new ApiError(403, "This quality requires Premium", "premium_required");
        set.quality = q;
      }
      if (typeof b.showDonor === "boolean") set.showDonor = b.showDonor;
      if (Object.keys(set).length) await db.update(users).set(set).where(eq(users.id, U(a).id));
      return me((await getUser(U(a).id))!);
    },
  },
  {
    method: "GET",
    pattern: "home",
    handler: async (c, a) => {
      const [pop, recent, mine] = await Promise.all([popularTracks(10), recentTracks(10), userHistory(U(a).id, 6)]);
      const t = tokenOf(c.req);
      return {
        popular: pop.map((x) => ({ ...publicTrack(x), playUrl: playUrl(x, t) })),
        recent: recent.map((x) => ({ ...publicTrack(x), playUrl: playUrl(x, t) })),
        mine: mine.map((h) => jobView(h.job, h.track, t)),
      };
    },
  },
  {
    method: "GET",
    pattern: "search",
    handler: async ({ url, req }, a) => {
      const q = (url.searchParams.get("q") ?? "").trim();
      if (q.length < 2) throw new ApiError(400, "Type at least 2 characters", "validation");
      if (!rateLimit(`mini-search:${U(a).id}`, 20, 60_000).ok) throw new ApiError(429, "Searching too fast", "rate_limited");
      const feat = await getSetting("app.features");
      const { tracks: found, errors } = await searchTracks(q, { limit: feat.resultLimit });
      const t = tokenOf(req);
      return { query: q, errors, results: found.map((x) => ({ ...publicTrack(x), playUrl: playUrl(x, t) })) };
    },
  },
  {
    method: "GET",
    pattern: "tracks/:id",
    handler: async ({ params, req }, a) => {
      const t = await getTrack(Number(params.id));
      if (!t || t.hidden) throw new ApiError(404, "Track not found", "not_found");
      const plan = await getUserPlan(U(a));
      const [fav] = await db.select().from(favorites).where(and(eq(favorites.userId, U(a).id), eq(favorites.trackId, t.id))).limit(1);
      return {
        ...publicTrack(t),
        playUrl: playUrl(t, tokenOf(req)),
        favorite: !!fav,
        qualities: t.downloadable ? availableQualities({ planMaxBitrate: plan.maxBitrate, sourceBitrateKbps: t.fileBitrate, ffmpeg: ffmpegAvailable() }) : [],
      };
    },
  },
  {
    method: "POST",
    pattern: "downloads",
    handler: async ({ body, req }, a) => {
      await enforceLaunch(U(a));
      const b = await body();
      const t = await getTrack(v.int(b.trackId, "trackId", { min: 1 }));
      if (!t) throw new ApiError(404, "Track not found", "not_found");
      const quality = typeof b.quality === "string" ? v.oneOf(b.quality, "quality", QUALITY_CHOICES) : U(a).quality;
      const res = await enqueueDownload({ user: U(a), track: t, quality, source: "miniapp" });
      if (!res.ok) throw new ApiError(res.code === "restricted" ? 403 : 422, res.message, res.code);
      return jobView(res.job, t, tokenOf(req));
    },
  },
  {
    method: "GET",
    pattern: "downloads",
    handler: async ({ req }, a) => {
      const t = tokenOf(req);
      return { items: (await userHistory(U(a).id, 50)).map((h) => jobView(h.job, h.track, t)) };
    },
  },
  {
    method: "GET",
    pattern: "downloads/:id",
    handler: async ({ params, req }, a) => {
      const j = await getJob(Number(params.id));
      if (!j || j.userId !== U(a).id) throw new ApiError(404, "Download not found", "not_found");
      const t = (await getTrack(j.trackId))!;
      return { ...jobView(j, t, tokenOf(req)), position: await queuePosition(j) };
    },
  },
  {
    method: "POST",
    pattern: "downloads/:id/cancel",
    handler: async ({ params }, a) => {
      const j = await cancelDownload(Number(params.id), U(a).id);
      if (!j) throw new ApiError(409, "This download can no longer be cancelled", "conflict");
      return { ok: true };
    },
  },
  {
    method: "POST",
    pattern: "downloads/:id/send",
    handler: async ({ params }, a) => {
      const u = U(a);
      if (u.isGuest || u.telegramId <= 0) throw new ApiError(400, "Open the app from Telegram to receive files in chat", "telegram_required");
      const j = await getJob(Number(params.id));
      if (!j || j.userId !== u.id || j.status !== "done") throw new ApiError(404, "Completed download not found", "not_found");
      if (!rateLimit(`mini-send:${u.id}`, 10, 60_000).ok) throw new ApiError(429, "Too many requests", "rate_limited");
      const t = (await getTrack(j.trackId))!;
      if (!t.filePath) throw new ApiError(410, "The file is no longer in the archive. Download it again.", "gone");
      const d = await prepareDeliverable(t, await getUserPlan(u), j.quality);
      try {
        await sendTrackToChat(t, u.telegramId, d);
      } catch (e) {
        throw new ApiError(502, e instanceof Error ? e.message : "Could not send to Telegram", "telegram_error");
      }
      return { ok: true };
    },
  },
  {
    method: "GET",
    pattern: "file/:id",
    handler: async ({ params, req }, a) => {
      const j = await getJob(Number(params.id));
      if (!j || j.userId !== U(a).id || j.status !== "done") throw new ApiError(404, "File not found", "not_found");
      const t = await getTrack(j.trackId);
      if (!t?.filePath) throw new ApiError(410, "The file is no longer in the archive. Download it again.", "gone");
      const d = await prepareDeliverable(t, await getUserPlan(U(a)), j.quality);
      return serveFile(req, d.path, d.mime, `${t.artist} - ${t.title}.${d.ext}`);
    },
  },
  {
    method: "GET",
    pattern: "stream/:id",
    handler: async ({ params, req }) => {
      const t = await getTrack(Number(params.id));
      if (!t?.filePath || t.hidden) throw new ApiError(404, "Not available", "not_found");
      const ext = t.fileFormat ?? "mp3";
      const mime = ({ mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", flac: "audio/flac", wav: "audio/wav", aac: "audio/aac" } as Record<string, string>)[ext] ?? "application/octet-stream";
      return serveFile(req, getStorage().absolutePath(t.filePath), mime);
    },
  },
  {
    method: "GET",
    pattern: "library",
    handler: async ({ req }, a) => {
      const hist = await userHistory(U(a).id, 200);
      const done = [...new Map(hist.filter((h) => h.job.status === "done").map((h) => [h.track.id, h])).values()];
      const t = tokenOf(req);
      return { items: done.map((h) => ({ ...publicTrack(h.track), playUrl: playUrl(h.track, t), lastJobId: h.job.id })) };
    },
  },
  {
    method: "GET",
    pattern: "favorites",
    handler: async ({ req }, a) => {
      const favs = await db.select({ t: favorites.trackId }).from(favorites).where(eq(favorites.userId, U(a).id)).orderBy(desc(favorites.createdAt));
      const rows = favs.length ? await db.select().from(tracks).where(inArray(tracks.id, favs.map((f) => f.t))) : [];
      const by = new Map(rows.map((r) => [r.id, r]));
      const t = tokenOf(req);
      return { items: favs.map((f) => by.get(f.t)).filter(Boolean).map((x) => ({ ...publicTrack(x!), playUrl: playUrl(x!, t) })) };
    },
  },
  {
    method: "POST",
    pattern: "favorites/:trackId",
    handler: async ({ params }, a) => {
      const id = Number(params.trackId);
      if (!(await getTrack(id))) throw new ApiError(404, "Track not found", "not_found");
      const del = await db.delete(favorites).where(and(eq(favorites.userId, U(a).id), eq(favorites.trackId, id))).returning();
      if (!del.length) await db.insert(favorites).values({ userId: U(a).id, trackId: id }).onConflictDoNothing();
      return { favorite: !del.length };
    },
  },
  {
    method: "POST",
    pattern: "invoice",
    handler: async ({ body }, a) => {
      const u = U(a);
      if (u.isGuest || u.telegramId <= 0) throw new ApiError(400, "Payments are only available inside Telegram", "telegram_required");
      if (!rateLimit(`mini-invoice:${u.id}`, 10, 60_000).ok) throw new ApiError(429, "Too many requests", "rate_limited");
      const b = await body();
      try {
        const spec =
          b.kind === "donation"
            ? await createInvoice(u, { kind: "donation", amount: v.int(b.amount, "amount", { min: 1, max: 100000 }) })
            : await createInvoice(u, { kind: "premium", planKey: v.str(b.plan, "plan", { max: 40 }) });
        const link = await tg<string>("createInvoiceLink", invoiceBody(spec));
        return { link };
      } catch (e) {
        if (e instanceof PaymentError) throw new ApiError(422, e.message, "payment");
        throw e;
      }
    },
  },
  {
    method: "POST",
    pattern: "support",
    handler: async ({ body }, a) => {
      const u = U(a);
      const b = await body();
      const msg = v.str(b.message, "message", { min: 5, max: 1000 });
      if (!rateLimit(`mini-support:${u.id}`, 3, 3600_000).ok) throw new ApiError(429, "You can send 3 messages per hour", "rate_limited");
      const admins = cfg().adminTelegramIds;
      if (!admins.length || !cfg().botToken) throw new ApiError(503, "Support inbox is not configured. Use the support link instead.", "not_configured");
      const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
      await Promise.allSettled(admins.map((id) => sendMessage(id, `<b>Support message</b> from ${esc(u.firstName ?? "user")} (@${esc(u.username ?? "-")}, id ${u.telegramId}):\n\n${esc(msg)}`)));
      return { ok: true };
    },
  },
];
