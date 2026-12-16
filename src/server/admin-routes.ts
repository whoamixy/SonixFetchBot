import { and, count, desc, eq, ilike, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { adminUsers, broadcasts, downloads, favorites, logs, payments, plans, tracks, users, type AdminUser } from "@/db/schema";
import { tg, TelegramError } from "@/bot/telegram";
import { registerWebhook } from "@/bot/webhook";
import { ApiError, json, v, type RouteDef } from "@/lib/api";
import { cfg, configStatus } from "@/lib/config";
import { log } from "@/lib/log";
import { addPremiumDays } from "@/lib/quality";
import { clientIp, hashPassword, originAllowed, rateLimit, signToken, verifyPassword, verifyToken } from "@/lib/security";
import { getSetting, SETTING_KEYS, setSetting, type SettingKey } from "@/lib/settings";
import { clearPlanCache } from "@/services/users";
import { ADAPTERS, listProviders, testProvider } from "@/providers/registry";
import { ffmpegAvailable } from "@/services/audio";
import { AUDIENCES, startBroadcast, type Audience } from "@/services/broadcast";
import { releaseFile, runArchiveCleanup } from "@/services/cleanup";
import { cancelDownload, enqueueDownload } from "@/services/downloads";
import { PaymentError, refundPayment } from "@/services/payments";
import { ensureSeed } from "@/services/seed";
import { cleanTmp } from "@/services/storage";
import { overview, workerStatus } from "@/services/stats";
import { likePattern } from "@/services/tracks";
import { sendMessage } from "@/bot/telegram";

export const COOKIE = "md_admin";
type Auth = { admin: AdminUser } | null;

const PERMS: Record<string, string[]> = {
  superadmin: ["*"],
  admin: ["read", "write", "users:write", "refund", "broadcast"],
  support: ["read", "users:write"],
};
export const can = (role: string, perm: string) => PERMS[role]?.includes("*") || PERMS[role]?.includes(perm) || false;

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return null;
}

export async function authenticateAdmin(req: Request, route: RouteDef<Auth>): Promise<Auth> {
  if (!originAllowed(req)) {
    log("warn", "security", "Blocked cross-origin admin request", { ip: clientIp(req) });
    throw new ApiError(403, "Cross-origin request blocked", "csrf");
  }
  if (route.public) return null;
  const payload = verifyToken<{ aid: number; k: string }>(readCookie(req, COOKIE));
  if (!payload || payload.k !== "admin") throw new ApiError(401, "Please sign in", "unauthorized");
  const [admin] = await db.select().from(adminUsers).where(eq(adminUsers.id, payload.aid)).limit(1);
  if (!admin || admin.disabled) throw new ApiError(401, "Please sign in", "unauthorized");
  if (!can(admin.role, route.perm ?? "read")) {
    log("warn", "security", "Admin permission denied", { admin: admin.username, route: route.pattern });
    throw new ApiError(403, "You do not have permission for this action", "forbidden");
  }
  return { admin };
}

const A = (a: Auth) => a!.admin;
const audit = (a: Auth, action: string, meta: Record<string, unknown> = {}) => log("info", "admin", action, { admin: A(a).username, ...meta });

function cookieHeader(req: Request, token: string, maxAge: number): string {
  const secure = new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  return `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

const page = (url: URL) => Math.max(1, Number(url.searchParams.get("page")) || 1);
const PAGE_SIZE = 25;

const pubAdmin = (a: AdminUser) => ({ id: a.id, username: a.username, role: a.role });

export const adminRoutes: RouteDef<Auth>[] = [
  /* ---------------- auth ---------------- */
  {
    method: "GET",
    pattern: "auth/me",
    public: true,
    handler: async ({ req }) => {
      await ensureSeed().catch(() => undefined);
      const [{ n }] = await db.select({ n: count() }).from(adminUsers);
      const payload = verifyToken<{ aid: number; k: string }>(readCookie(req, COOKIE));
      let admin: AdminUser | undefined;
      if (payload?.k === "admin") [admin] = await db.select().from(adminUsers).where(eq(adminUsers.id, payload.aid)).limit(1);
      return { admin: admin && !admin.disabled ? pubAdmin(admin) : null, needsSetup: n === 0 };
    },
  },
  {
    method: "POST",
    pattern: "auth/setup",
    public: true,
    handler: async ({ req, body }) => {
      if (!rateLimit(`adminsetup:${clientIp(req)}`, 5, 3600_000).ok) throw new ApiError(429, "Too many attempts", "rate_limited");
      const [{ n }] = await db.select({ n: count() }).from(adminUsers);
      if (n > 0) throw new ApiError(403, "Setup already completed", "forbidden");
      const b = await body();
      const username = v.str(b.username, "username", { min: 3, max: 40 }).toLowerCase();
      const password = v.str(b.password, "password", { min: 10, max: 200 });
      const [row] = await db.insert(adminUsers).values({ username, passwordHash: hashPassword(password), role: "superadmin" }).onConflictDoNothing().returning();
      if (!row) throw new ApiError(409, "Username already exists", "conflict");
      log("info", "security", "First superadmin created via setup page", { username });
      return json({ admin: pubAdmin(row) }, 200, { "set-cookie": cookieHeader(req, signToken({ aid: row.id, k: "admin" }, 12 * 3600), 12 * 3600) });
    },
  },
  {
    method: "POST",
    pattern: "auth/login",
    public: true,
    handler: async ({ req, body }) => {
      const ip = clientIp(req);
      const b = await body();
      const username = v.str(b.username, "username", { max: 60 }).toLowerCase();
      const password = v.str(b.password, "password", { max: 200 });
      if (!rateLimit(`adminlogin:ip:${ip}`, 15, 900_000).ok || !rateLimit(`adminlogin:u:${username}`, 10, 900_000).ok) {
        log("warn", "security", "Admin login rate limited", { ip, username });
        throw new ApiError(429, "Too many attempts. Try again later.", "rate_limited");
      }
      await ensureSeed().catch(() => undefined);
      const [admin] = await db.select().from(adminUsers).where(eq(adminUsers.username, username)).limit(1);
      if (admin?.lockedUntil && admin.lockedUntil > new Date()) throw new ApiError(423, "Account temporarily locked. Try again later.", "locked");
      const ok = admin && !admin.disabled ? verifyPassword(password, admin.passwordHash) : (verifyPassword(password, "scrypt$00$00"), false);
      if (!ok || !admin) {
        if (admin) {
          const fails = admin.failedAttempts + 1;
          await db.update(adminUsers).set({ failedAttempts: fails, lockedUntil: fails >= 5 ? new Date(Date.now() + 15 * 60_000) : null }).where(eq(adminUsers.id, admin.id));
        }
        log("warn", "security", "Failed admin login", { ip, username });
        throw new ApiError(401, "Invalid username or password", "invalid_credentials");
      }
      await db.update(adminUsers).set({ failedAttempts: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(adminUsers.id, admin.id));
      log("info", "security", "Admin login", { username, ip });
      return json({ admin: pubAdmin(admin) }, 200, { "set-cookie": cookieHeader(req, signToken({ aid: admin.id, k: "admin" }, 12 * 3600), 12 * 3600) });
    },
  },
  { method: "POST", pattern: "auth/logout", public: true, handler: async ({ req }) => json({ ok: true }, 200, { "set-cookie": cookieHeader(req, "", 0) }) },

  /* ---------------- overview ---------------- */
  { method: "GET", pattern: "stats", handler: async () => overview() },

  /* ---------------- users ---------------- */
  {
    method: "GET",
    pattern: "users",
    handler: async ({ url }) => {
      const q = (url.searchParams.get("q") ?? "").trim().slice(0, 60);
      const filter = url.searchParams.get("filter");
      const conds: (SQL | undefined)[] = [];
      if (q) {
        const p = likePattern(q);
        conds.push(or(ilike(users.username, p), ilike(users.firstName, p), /^-?\d+$/.test(q) ? eq(users.telegramId, Number(q)) : undefined));
      }
      if (filter === "premium") conds.push(sql`${users.premiumUntil} > now() and ${users.plan} <> 'free'`);
      if (filter === "free") conds.push(eq(users.plan, "free"));
      if (filter === "restricted") conds.push(eq(users.status, "restricted"));
      if (filter === "admins") conds.push(eq(users.role, "admin"));
      const where = and(...conds);
      const [{ n }] = await db.select({ n: count() }).from(users).where(where);
      const items = await db.select().from(users).where(where).orderBy(desc(users.lastSeenAt)).limit(PAGE_SIZE).offset((page(url) - 1) * PAGE_SIZE);
      return { total: n, pageSize: PAGE_SIZE, items };
    },
  },
  {
    method: "GET",
    pattern: "users/:id",
    handler: async ({ params }) => {
      const id = Number(params.id);
      const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (!user) throw new ApiError(404, "User not found", "not_found");
      const history = await db
        .select({ job: downloads, title: tracks.title, artist: tracks.artist })
        .from(downloads)
        .innerJoin(tracks, eq(tracks.id, downloads.trackId))
        .where(eq(downloads.userId, id))
        .orderBy(desc(downloads.createdAt))
        .limit(30);
      const pay = await db.select().from(payments).where(eq(payments.userId, id)).orderBy(desc(payments.createdAt)).limit(20);
      const [{ favs }] = await db.select({ favs: count() }).from(favorites).where(eq(favorites.userId, id));
      return { user, downloads: history, payments: pay, favorites: favs };
    },
  },
  {
    method: "PATCH",
    pattern: "users/:id",
    perm: "users:write",
    handler: async ({ params, body }, a) => {
      const id = Number(params.id);
      const b = await body();
      const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (!user) throw new ApiError(404, "User not found", "not_found");
      const set: Partial<typeof users.$inferInsert> = {};
      if (b.status !== undefined) {
        set.status = v.oneOf(b.status, "status", ["active", "restricted"] as const);
        set.restrictedReason = set.status === "restricted" ? v.str(b.reason, "reason", { optional: true, max: 200 }) || null : null;
      }
      if (b.role !== undefined) {
        if (!can(A(a).role, "superadmin")) throw new ApiError(403, "Only superadmins can change roles", "forbidden");
        set.role = v.oneOf(b.role, "role", ["user", "admin"] as const);
      }
      if (b.customDailyLimit !== undefined) {
        if (!can(A(a).role, "write")) throw new ApiError(403, "Not allowed", "forbidden");
        set.customDailyLimit = b.customDailyLimit === null ? null : v.int(b.customDailyLimit, "customDailyLimit", { min: 0, max: 100000 });
      }
      if (b.grantPremiumDays !== undefined) {
        if (!can(A(a).role, "write")) throw new ApiError(403, "Not allowed", "forbidden");
        const days = v.int(b.grantPremiumDays, "grantPremiumDays", { min: 1, max: 3650 });
        set.plan = "premium";
        set.premiumUntil = addPremiumDays(user.premiumUntil, days);
      }
      if (b.revokePremium === true) {
        if (!can(A(a).role, "write")) throw new ApiError(403, "Not allowed", "forbidden");
        set.plan = "free";
        set.premiumUntil = null;
      }
      if (!Object.keys(set).length) throw new ApiError(400, "Nothing to update", "validation");
      const [row] = await db.update(users).set(set).where(eq(users.id, id)).returning();
      audit(a, "Updated user", { userId: id, changes: Object.keys(set) });
      return row;
    },
  },

  /* ---------------- archive / tracks ---------------- */
  {
    method: "GET",
    pattern: "tracks",
    handler: async ({ url }) => {
      const q = (url.searchParams.get("q") ?? "").trim().slice(0, 60);
      const conds: (SQL | undefined)[] = [];
      if (url.searchParams.get("archived") !== "0") conds.push(sql`${tracks.fileHash} is not null`);
      if (q) {
        const p = likePattern(q);
        conds.push(or(ilike(tracks.title, p), ilike(tracks.artist, p), ilike(tracks.album, p)));
      }
      const where = and(...conds);
      const [{ n }] = await db.select({ n: count() }).from(tracks).where(where);
      const items = await db.select().from(tracks).where(where).orderBy(desc(tracks.updatedAt)).limit(PAGE_SIZE).offset((page(url) - 1) * PAGE_SIZE);
      return { total: n, pageSize: PAGE_SIZE, items };
    },
  },
  {
    method: "GET",
    pattern: "tracks/duplicates",
    handler: async () => {
      const groups = (await db.execute(sql`select file_hash, count(*)::int n from tracks where file_hash is not null group by file_hash having count(*) > 1 order by n desc limit 50`)).rows as { file_hash: string; n: number }[];
      const hashes = groups.map((g) => g.file_hash);
      const items = hashes.length ? await db.select().from(tracks).where(inArray(tracks.fileHash, hashes)) : [];
      return { groups: groups.map((g) => ({ hash: g.file_hash, tracks: items.filter((t) => t.fileHash === g.file_hash) })) };
    },
  },
  {
    method: "PATCH",
    pattern: "tracks/:id",
    perm: "write",
    handler: async ({ params, body }, a) => {
      const b = await body();
      if (typeof b.hidden !== "boolean") throw new ApiError(400, "hidden must be boolean", "validation");
      const [row] = await db.update(tracks).set({ hidden: b.hidden }).where(eq(tracks.id, Number(params.id))).returning();
      if (!row) throw new ApiError(404, "Track not found", "not_found");
      audit(a, b.hidden ? "Hid track" : "Unhid track", { trackId: row.id });
      return row;
    },
  },
  {
    method: "DELETE",
    pattern: "tracks/:id/file",
    perm: "write",
    handler: async ({ params }, a) => {
      const id = Number(params.id);
      const removed = await releaseFile(id);
      audit(a, "Removed archived file", { trackId: id, fileDeleted: removed });
      return { ok: true, fileDeleted: removed };
    },
  },
  {
    method: "DELETE",
    pattern: "tracks/:id",
    perm: "write",
    handler: async ({ params }, a) => {
      const id = Number(params.id);
      await releaseFile(id);
      await db.delete(favorites).where(eq(favorites.trackId, id));
      await db.delete(tracks).where(eq(tracks.id, id));
      audit(a, "Deleted track", { trackId: id });
      return { ok: true };
    },
  },

  /* ---------------- downloads ---------------- */
  {
    method: "GET",
    pattern: "downloads",
    handler: async ({ url }) => {
      const status = url.searchParams.get("status");
      const where = status ? eq(downloads.status, status) : undefined;
      const items = await db
        .select({ job: downloads, title: tracks.title, artist: tracks.artist, provider: tracks.provider, username: users.username, firstName: users.firstName })
        .from(downloads)
        .innerJoin(tracks, eq(tracks.id, downloads.trackId))
        .innerJoin(users, eq(users.id, downloads.userId))
        .where(where)
        .orderBy(desc(downloads.createdAt))
        .limit(60);
      return { items };
    },
  },
  {
    method: "POST",
    pattern: "downloads/:id/cancel",
    perm: "write",
    handler: async ({ params }, a) => {
      const j = await cancelDownload(Number(params.id));
      if (!j) throw new ApiError(409, "Job is not active", "conflict");
      audit(a, "Cancelled download", { jobId: j.id });
      return { ok: true };
    },
  },

  {
    method: "POST",
    pattern: "downloads/clear-stuck",
    perm: "write",
    handler: async ({ body }, a) => {
      const b = await body();
      if (b.confirm !== "CLEAR") throw new ApiError(400, "Type CLEAR to confirm", "validation");
      // Truly wedged: processing with no heartbeat for 15+ minutes. The stale-job sweeper
      // re-queues jobs that went quiet for only 2 minutes; this is a stronger manual action.
      const cutoff = new Date(Date.now() - 15 * 60_000);
      const rows = await db
        .update(downloads)
        .set({ status: "failed", stage: "failed", error: "Cleared as stuck", completedAt: new Date() })
        .where(and(eq(downloads.status, "processing"), lt(downloads.heartbeatAt, cutoff)))
        .returning({ id: downloads.id });
      audit(a, "Cleared stuck jobs", { count: rows.length });
      return { cleared: rows.length };
    },
  },
  {
    method: "POST",
    pattern: "downloads/:id/retry",
    perm: "write",
    handler: async ({ params }, a) => {
      const id = Number(params.id);
      const [job] = await db.select().from(downloads).where(eq(downloads.id, id)).limit(1);
      if (!job) throw new ApiError(404, "Job not found", "not_found");
      if (job.status !== "failed") throw new ApiError(409, "Only failed jobs can be retried", "conflict");
      const [user] = await db.select().from(users).where(eq(users.id, job.userId)).limit(1);
      const [track] = await db.select().from(tracks).where(eq(tracks.id, job.trackId)).limit(1);
      if (!user) throw new ApiError(409, "The job's user no longer exists", "conflict");
      if (!track) throw new ApiError(409, "The job's track no longer exists", "conflict");
      // A fresh job is queued through the same gates as user-driven downloads (maintenance,
      // downloads-enabled, daily limits, concurrency). The old failed row is never rewritten.
      const res = await enqueueDownload({ user, track, quality: job.quality, source: "bot" });
      if (!res.ok) throw new ApiError(422, res.message, res.code);
      if (res.existing) throw new ApiError(409, "An active job for this track already exists", "conflict");
      audit(a, "Retried failed job", { jobId: id, newJobId: res.job.id });
      return { ok: true, jobId: res.job.id };
    },
  },

  /* ---------------- providers ---------------- */
  { method: "GET", pattern: "providers", handler: async () => ({ items: await listProviders() }) },
  {
    method: "PATCH",
    pattern: "providers/:key",
    perm: "write",
    handler: async ({ params, body }, a) => {
      const { providers } = await import("@/db/schema");
      const b = await body();
      const set: Partial<typeof providers.$inferInsert> = {};
      if (typeof b.enabled === "boolean") set.enabled = b.enabled;
      if (b.priority !== undefined) set.priority = v.int(b.priority, "priority", { min: 0, max: 1000 });
      if (b.config !== undefined) {
        const cfgIn = b.config as Record<string, unknown>;
        if (!cfgIn || typeof cfgIn !== "object" || Array.isArray(cfgIn) || JSON.stringify(cfgIn).length > 2000) throw new ApiError(400, "Invalid config", "validation");
        const clean: Record<string, unknown> = {};
        for (const k of ["limit", "timeoutMs"]) if (cfgIn[k] !== undefined) clean[k] = v.int(cfgIn[k], k, { min: 1, max: 30000 });
        set.config = clean;
      }
      const [row] = await db.update(providers).set(set).where(eq(providers.key, params.key)).returning();
      if (!row) throw new ApiError(404, "Provider not found", "not_found");
      audit(a, "Updated provider", { provider: row.key, changes: Object.keys(set) });
      return row;
    },
  },
  {
    method: "POST",
    pattern: "providers/:key/test",
    perm: "write",
    handler: async ({ params }) => {
      if (!ADAPTERS[params.key] && params.key !== "archive") throw new ApiError(404, "Provider not found", "not_found");
      return testProvider(params.key);
    },
  },

  /* ---------------- bot settings ---------------- */
  {
    method: "GET",
    pattern: "settings",
    handler: async () => {
      const out: Record<string, unknown> = {};
      for (const k of SETTING_KEYS) out[k] = await getSetting(k);
      return out;
    },
  },
  {
    method: "PUT",
    pattern: "settings/:key",
    perm: "write",
    handler: async ({ params, body }, a) => {
      if (!SETTING_KEYS.includes(params.key as SettingKey)) throw new ApiError(404, "Unknown setting group", "not_found");
      try {
        await setSetting(params.key as SettingKey, await body());
      } catch (e) {
        if (e instanceof ApiError) throw e;
        throw new ApiError(400, e instanceof Error ? e.message : "Invalid settings", "validation");
      }
      audit(a, "Updated settings", { group: params.key });
      return getSetting(params.key as SettingKey);
    },
  },

  /* ---------------- plans & payments ---------------- */
  { method: "GET", pattern: "plans", handler: async () => ({ items: await db.select().from(plans).orderBy(plans.sortOrder) }) },
  {
    method: "PUT",
    pattern: "plans/:key",
    perm: "write",
    handler: async ({ params, body }, a) => {
      const b = await body();
      const set: Partial<typeof plans.$inferInsert> = {
        name: v.str(b.name, "name", { min: 1, max: 40 }),
        description: v.str(b.description, "description", { optional: true, max: 200 }),
        // Free is always limited (>= 1). Other plans may pass -1 = unlimited.
        dailyLimit: v.int(b.dailyLimit, "dailyLimit", { min: params.key === "free" ? 1 : -1, max: 100000 }),
        maxFileMb: v.int(b.maxFileMb, "maxFileMb", { min: 1, max: 2000 }),
        maxBitrate: v.int(b.maxBitrate, "maxBitrate", { min: 0, max: 320 }),
        concurrentJobs: v.int(b.concurrentJobs, "concurrentJobs", { min: 1, max: 20 }),
        priority: v.int(b.priority, "priority", { min: 0, max: 100 }),
        priceStars: params.key === "free" ? 0 : v.int(b.priceStars, "priceStars", { min: 0, max: 100000 }),
        durationDays: v.int(b.durationDays, "durationDays", { min: 0, max: 3650 }),
        active: typeof b.active === "boolean" ? b.active : true,
        features: Array.isArray(b.features) ? b.features.map((f) => String(f).slice(0, 100)).slice(0, 12) : [],
      };
      const [row] = await db.update(plans).set(set).where(eq(plans.key, params.key)).returning();
      if (!row) throw new ApiError(404, "Plan not found", "not_found");
      clearPlanCache();
      audit(a, "Updated plan", { plan: row.key });
      return row;
    },
  },
  {
    method: "GET",
    pattern: "payments",
    handler: async ({ url }) => {
      const status = url.searchParams.get("status");
      const items = await db
        .select({ p: payments, username: users.username, firstName: users.firstName, telegramId: users.telegramId })
        .from(payments)
        .innerJoin(users, eq(users.id, payments.userId))
        .where(status ? eq(payments.status, status) : undefined)
        .orderBy(desc(payments.createdAt))
        .limit(80);
      return { items: items.map((i) => ({ ...i, p: { ...i.p, nonce: undefined } })) };
    },
  },
  {
    method: "POST",
    pattern: "payments/:id/refund",
    perm: "refund",
    handler: async ({ params }, a) => {
      try {
        await refundPayment(Number(params.id));
      } catch (e) {
        throw new ApiError(e instanceof PaymentError ? 409 : 502, e instanceof Error ? e.message : "Refund failed", "refund_failed");
      }
      audit(a, "Refunded payment", { paymentId: Number(params.id) });
      return { ok: true };
    },
  },

  /* ---------------- broadcasts ---------------- */
  {
    method: "GET",
    pattern: "broadcasts",
    handler: async () => {
      const rows = await db.select().from(broadcasts).orderBy(desc(broadcasts.createdAt)).limit(30);
      return {
        items: rows.map((b) => ({
          ...b,
          // a draft with a future run_at is scheduled, not simply pending
          effectiveStatus: b.status === "draft" && b.runAt && b.runAt.getTime() > Date.now() ? "scheduled" : b.status,
          scheduledFor: b.status === "draft" && b.runAt ? b.runAt.toISOString() : null,
        })),
      };
    },
  },
  {
    method: "POST",
    pattern: "broadcasts",
    perm: "broadcast",
    handler: async ({ body }, a) => {
      const b = await body();
      const text = v.str(b.text, "text", { min: 2, max: 3500 });
      const audience = v.oneOf(b.audience ?? "all", "audience", AUDIENCES);
      let runAt: Date | null = null;
      if (b.runAt !== undefined && b.runAt !== null && b.runAt !== "") {
        const d = new Date(String(b.runAt));
        if (Number.isNaN(d.getTime())) throw new ApiError(400, "runAt must be a valid date", "validation");
        if (d.getTime() <= Date.now() + 60_000) throw new ApiError(400, "runAt must be at least one minute in the future", "validation");
        if (d.getTime() > Date.now() + 7 * 24 * 3600_000) throw new ApiError(400, "runAt cannot be more than 7 days in the future", "validation");
        runAt = d;
      }
      const [row] = await db
        .insert(broadcasts)
        .values({ text, audience, runAt, createdBy: A(a).username })
        .returning();
      audit(a, "Created broadcast draft", { id: row.id, scheduledFor: runAt ? runAt.toISOString() : null });
      return row;
    },
  },
  {
    method: "POST",
    pattern: "broadcasts/preview",
    perm: "broadcast",
    handler: async ({ body }) => {
      const b = await body();
      const text = v.str(b.text, "text", { min: 2, max: 3500 });
      const target = b.telegramId ? v.int(b.telegramId, "telegramId", { min: 1 }) : cfg().adminTelegramIds[0];
      if (!target) throw new ApiError(400, "Provide a Telegram ID or set ADMIN_TELEGRAM_IDS", "validation");
      try {
        await sendMessage(target, text);
      } catch (e) {
        throw new ApiError(502, `Telegram rejected the preview: ${e instanceof Error ? e.message : "error"}`, "telegram_error");
      }
      return { ok: true, sentTo: target };
    },
  },
  {
    method: "POST",
    pattern: "broadcasts/:id/start",
    perm: "broadcast",
    handler: async ({ params }, a) => {
      if (!cfg().botToken) throw new ApiError(400, "TELEGRAM_BOT_TOKEN is not configured", "not_configured");
      try {
        await startBroadcast(Number(params.id));
      } catch (e) {
        throw new ApiError(409, e instanceof Error ? e.message : "Cannot start", "conflict");
      }
      audit(a, "Started broadcast", { id: Number(params.id) });
      return { ok: true };
    },
  },
  {
    method: "POST",
    pattern: "broadcasts/:id/cancel",
    perm: "broadcast",
    handler: async ({ params }, a) => {
      const r = await db.update(broadcasts).set({ status: "cancelled", finishedAt: new Date() }).where(and(eq(broadcasts.id, Number(params.id)), inArray(broadcasts.status, ["draft", "sending"]))).returning();
      if (!r.length) throw new ApiError(409, "Broadcast is not active", "conflict");
      audit(a, "Cancelled broadcast", { id: r[0].id });
      return { ok: true };
    },
  },

  /* ---------------- logs ---------------- */
  {
    method: "GET",
    pattern: "logs",
    handler: async ({ url }) => {
      const category = url.searchParams.get("category");
      const level = url.searchParams.get("level");
      const q = (url.searchParams.get("q") ?? "").trim().slice(0, 60);
      const items = await db
        .select()
        .from(logs)
        .where(and(category ? eq(logs.category, category) : undefined, level ? eq(logs.level, level) : undefined, q ? ilike(logs.message, likePattern(q)) : undefined))
        .orderBy(desc(logs.id))
        .limit(150);
      return { items };
    },
  },

  /* ---------------- system ---------------- */
  {
    method: "GET",
    pattern: "system",
    handler: async () => {
      const c = cfg();
      let bot: unknown = null;
      let webhook: unknown = null;
      if (c.botToken) {
        bot = await tg("getMe").then((m) => ({ username: m.username, name: m.first_name })).catch((e) => ({ error: String(e.message) }));
        webhook = await tg("getWebhookInfo")
          .then((w) => ({ url: w.url, pending: w.pending_update_count, lastError: w.last_error_message ?? null, lastErrorDate: w.last_error_date ?? null }))
          .catch((e) => ({ error: String(e.message) }));
      }
      return { config: configStatus(), ffmpeg: ffmpegAvailable(), workers: await workerStatus(), bot, webhook, webhookTarget: c.appUrl ? `${c.appUrl}/api/telegram/webhook` : null };
    },
  },
  {
    method: "POST",
    pattern: "system/webhook",
    perm: "superadmin",
    handler: async ({ body }, a) => {
      const c = cfg();
      const b = await body();
      if (!c.botToken) throw new ApiError(400, "TELEGRAM_BOT_TOKEN is not set", "not_configured");
      if (b.action === "delete") {
        await tg("deleteWebhook");
        audit(a, "Deleted webhook");
        return { ok: true };
      }
      let url: string;
      try {
        url = await registerWebhook();
      } catch (e) {
        if (e instanceof TelegramError) throw e;
        throw new ApiError(400, e instanceof Error ? e.message : "Webhook registration failed", "not_configured");
      }
      audit(a, "Webhook configured");
      return { ok: true, url };
    },
  },
  {
    method: "POST",
    pattern: "system/cleanup",
    perm: "write",
    handler: async (_c, a) => {
      const tmp = await cleanTmp(0);
      const arch = await runArchiveCleanup();
      audit(a, "Manual cleanup", { tmp, archive: arch.removed });
      return { tmpRemoved: tmp, archiveRemoved: arch.removed };
    },
  },

  /* ---------------- admin team ---------------- */
  {
    method: "GET",
    pattern: "admins",
    perm: "superadmin",
    handler: async () => ({ items: (await db.select().from(adminUsers).orderBy(adminUsers.id)).map((x) => ({ id: x.id, username: x.username, role: x.role, disabled: x.disabled, lastLoginAt: x.lastLoginAt })) }),
  },
  {
    method: "POST",
    pattern: "admins",
    perm: "superadmin",
    handler: async ({ body }, a) => {
      const b = await body();
      const username = v.str(b.username, "username", { min: 3, max: 40 }).toLowerCase();
      const [row] = await db
        .insert(adminUsers)
        .values({ username, passwordHash: hashPassword(v.str(b.password, "password", { min: 10, max: 200 })), role: v.oneOf(b.role ?? "admin", "role", ["superadmin", "admin", "support"] as const) })
        .onConflictDoNothing()
        .returning();
      if (!row) throw new ApiError(409, "Username already exists", "conflict");
      audit(a, "Created admin account", { username, role: row.role });
      return pubAdmin(row);
    },
  },
  {
    method: "PATCH",
    pattern: "admins/:id",
    perm: "superadmin",
    handler: async ({ params, body }, a) => {
      const id = Number(params.id);
      const b = await body();
      const set: Partial<typeof adminUsers.$inferInsert> = {};
      if (typeof b.disabled === "boolean") {
        if (id === A(a).id) throw new ApiError(400, "You cannot disable your own account", "validation");
        set.disabled = b.disabled;
      }
      if (b.role !== undefined) {
        if (id === A(a).id) throw new ApiError(400, "You cannot change your own role", "validation");
        set.role = v.oneOf(b.role, "role", ["superadmin", "admin", "support"] as const);
      }
      if (b.password !== undefined) set.passwordHash = hashPassword(v.str(b.password, "password", { min: 10, max: 200 }));
      if (!Object.keys(set).length) throw new ApiError(400, "Nothing to update", "validation");
      const [row] = await db.update(adminUsers).set({ ...set, failedAttempts: 0, lockedUntil: null }).where(eq(adminUsers.id, id)).returning();
      if (!row) throw new ApiError(404, "Admin not found", "not_found");
      audit(a, "Updated admin account", { id, changes: Object.keys(set) });
      return pubAdmin(row);
    },
  },
];
