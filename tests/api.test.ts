import crypto from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { db } from "@/db";
import { adminUsers, broadcasts, downloads, payments, tracks, users } from "@/db/schema";
import { DELETE as ADEL, GET as AGET, PATCH as APATCH, POST as APOST, PUT as APUT } from "@/app/api/admin/[...path]/route";
import { GET as MGET, PATCH as MPATCH, POST as MPOST } from "@/app/api/miniapp/[...path]/route";
import { POST as WEBHOOK } from "@/app/api/telegram/webhook/route";
import { GET as HEALTH } from "@/app/api/health/route";
import { hashPassword } from "@/lib/security";
import { tickBroadcasts } from "@/services/broadcast";
import { upsertProviderTrack } from "@/services/tracks";
import { upsertTelegramUser } from "@/services/users";
import { fakeTelegram, freshDb } from "./helpers";

vi.mock("@/services/search", async () => {
  const { db } = await import("@/db");
  const { tracks } = await import("@/db/schema");
  return { searchTracks: vi.fn(async () => ({ tracks: await db.select().from(tracks).limit(5), errors: [] })), clearSearchCache: () => undefined };
});

const BOT = "123456:TEST-TOKEN-NOT-REAL";
let tg: ReturnType<typeof fakeTelegram>;
beforeEach(async () => {
  await freshDb();
  tg = fakeTelegram((m) => (m === "createInvoiceLink" ? { ok: true, result: "https://t.me/$invoice123" } : undefined));
});
afterEach(() => tg.restore());

/* ------------------------------------------------------------- helpers */
type H = typeof AGET;
async function call(h: H, base: string, method: string, path: string, opts: { body?: unknown; cookie?: string; token?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { host: "app.test", ...(opts.headers ?? {}) };
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const req = new Request(`http://app.test/api/${base}/${path}`, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  const res = await h(req, { params: Promise.resolve({ path: path.split("?")[0].split("/") }) });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* binary */ }
  return { status: res.status, json, headers: res.headers, text };
}

const admin = {
  get: (p: string, cookie?: string) => call(AGET, "admin", "GET", p, { cookie }),
  post: (p: string, body: unknown, cookie?: string, headers?: Record<string, string>) => call(APOST, "admin", "POST", p, { body, cookie, headers }),
  put: (p: string, body: unknown, cookie?: string) => call(APUT, "admin", "PUT", p, { body, cookie }),
  patch: (p: string, body: unknown, cookie?: string) => call(APATCH, "admin", "PATCH", p, { body, cookie }),
  del: (p: string, cookie?: string) => call(ADEL, "admin", "DELETE", p, { cookie }),
};

async function makeAdmin(username: string, role: string, password = "very-secret-pass") {
  await db.insert(adminUsers).values({ username, passwordHash: hashPassword(password), role });
  const r = await admin.post("auth/login", { username, password });
  expect(r.status).toBe(200);
  return r.headers.get("set-cookie")!.split(";")[0];
}

/* --------------------------------------------------------------- admin */
describe("admin authentication", () => {
  it("first-run setup creates a superadmin once, with a hardened cookie", async () => {
    expect((await admin.get("auth/me")).json).toMatchObject({ admin: null, needsSetup: true });
    const r = await admin.post("auth/setup", { username: "Boss", password: "a-long-password" });
    expect(r.status).toBe(200);
    const cookie = r.headers.get("set-cookie")!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect((await admin.post("auth/setup", { username: "x2x", password: "another-long-pass" })).status).toBe(403);
    const [row] = await db.select().from(adminUsers);
    expect(row.username).toBe("boss");
    expect(row.passwordHash).not.toContain("a-long-password");
    expect((await admin.get("auth/me", cookie.split(";")[0])).json.admin).toMatchObject({ username: "boss", role: "superadmin" });
  });

  it("rejects short passwords on setup", async () => {
    expect((await admin.post("auth/setup", { username: "boss", password: "short" })).status).toBe(400);
  });

  it("login rejects bad credentials without revealing which part was wrong, then locks out", async () => {
    await db.insert(adminUsers).values({ username: "root", passwordHash: hashPassword("right-password"), role: "admin" });
    const unknown = await admin.post("auth/login", { username: "nobody", password: "x" });
    const wrong = await admin.post("auth/login", { username: "root", password: "wrong" });
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unknown.json.error).toBe(wrong.json.error);
    for (let i = 0; i < 4; i++) await admin.post("auth/login", { username: "root", password: "wrong" });
    expect((await admin.post("auth/login", { username: "root", password: "right-password" })).status).toBe(423);
  });

  it("protected routes require a valid session", async () => {
    expect((await admin.get("stats")).status).toBe(401);
    expect((await admin.get("stats", "md_admin=forged.token")).status).toBe(401);
    const cookie = await makeAdmin("root", "admin");
    const r = await admin.get("stats", cookie);
    expect(r.status).toBe(200);
    expect(r.json.users).toBeDefined();
    expect(r.json.series.downloads).toHaveLength(14);
  });

  it("logout clears the cookie; disabled admins lose access immediately", async () => {
    const cookie = await makeAdmin("root", "admin");
    expect((await admin.post("auth/logout", {})).headers.get("set-cookie")).toMatch(/Max-Age=0/);
    await db.update(adminUsers).set({ disabled: true });
    expect((await admin.get("stats", cookie)).status).toBe(401);
  });

  it("blocks cross-origin (CSRF) mutations", async () => {
    const cookie = await makeAdmin("root", "superadmin");
    const r = await admin.post("broadcasts", { text: "hello there" }, cookie, { origin: "https://evil.example" });
    expect(r.status).toBe(403);
    expect(r.json.code).toBe("csrf");
  });

  it("unknown routes → 404, wrong method → 405, oversized body → 413", async () => {
    const cookie = await makeAdmin("root", "admin");
    expect((await admin.get("nope", cookie)).status).toBe(404);
    expect((await admin.del("stats", cookie)).status).toBe(405);
    const big = await call(APOST, "admin", "POST", "broadcasts", { cookie, body: { text: "x".repeat(200_000) } });
    expect(big.status).toBe(413);
  });
});

describe("role-based access control", () => {
  it("support is read-only (+ user moderation); admin can't manage admins; superadmin can", async () => {
    const support = await makeAdmin("sup", "support");
    const adm = await makeAdmin("adm", "admin");
    const su = await makeAdmin("boss", "superadmin");
    const u = await upsertTelegramUser({ id: 5001, first_name: "Target" });

    expect((await admin.get("users", support)).status).toBe(200);
    expect((await admin.patch(`users/${u.id}`, { status: "restricted", reason: "spam" }, support)).status).toBe(200);
    expect((await db.select().from(users).where(eq(users.id, u.id)))[0].status).toBe("restricted");
    expect((await admin.patch(`users/${u.id}`, { status: "active" }, support)).status).toBe(200);
    expect((await admin.patch(`users/${u.id}`, { grantPremiumDays: 30 }, support)).status).toBe(403);
    expect((await admin.patch("providers/jamendo", { enabled: false }, support)).status).toBe(403);
    expect((await admin.post("broadcasts", { text: "hello there" }, support)).status).toBe(403);
    expect((await admin.post("payments/1/refund", {}, support)).status).toBe(403);

    expect((await admin.patch(`users/${u.id}`, { role: "admin" }, adm)).status).toBe(403);
    expect((await admin.get("admins", adm)).status).toBe(403);
    expect((await admin.post("system/webhook", { action: "delete" }, adm)).status).toBe(403);

    expect((await admin.patch(`users/${u.id}`, { role: "admin" }, su)).status).toBe(200);
    expect((await admin.get("admins", su)).status).toBe(200);
    const created = await admin.post("admins", { username: "newbie", password: "long-enough-pass", role: "support" }, su);
    expect(created.status).toBe(200);
    expect(JSON.stringify(created.json)).not.toContain("passwordHash");
    expect((await admin.patch(`admins/${(await db.select().from(adminUsers).where(eq(adminUsers.username, "boss")))[0].id}`, { disabled: true }, su)).status).toBe(400);
  });
});

describe("admin management features", () => {
  it("users: search, grant/revoke premium, custom limits, history", async () => {
    const cookie = await makeAdmin("adm", "admin");
    const u = await upsertTelegramUser({ id: 5002, first_name: "Searchable", username: "findme" });
    expect((await admin.get("users?q=findme", cookie)).json.items).toHaveLength(1);
    expect((await admin.get("users?q=5002", cookie)).json.items).toHaveLength(1);
    expect((await admin.get("users?q=zzzz", cookie)).json.items).toHaveLength(0);
    expect((await admin.get("users?q=%25", cookie)).json.items).toHaveLength(0); // LIKE wildcard is escaped
    await admin.patch(`users/${u.id}`, { grantPremiumDays: 10 }, cookie);
    let [row] = await db.select().from(users).where(eq(users.id, u.id));
    expect(row.plan).toBe("premium");
    await admin.patch(`users/${u.id}`, { customDailyLimit: 3 }, cookie);
    await admin.patch(`users/${u.id}`, { revokePremium: true }, cookie);
    [row] = await db.select().from(users).where(eq(users.id, u.id));
    expect(row).toMatchObject({ plan: "free", premiumUntil: null, customDailyLimit: 3 });
    expect((await admin.get(`users/${u.id}`, cookie)).json.user.id).toBe(u.id);
    expect((await admin.patch(`users/${u.id}`, { status: "weird" }, cookie)).status).toBe(400);
    expect((await admin.patch("users/99999", { status: "active" }, cookie)).status).toBe(404);
  });

  it("providers: enable/disable, config validation, listing", async () => {
    const cookie = await makeAdmin("adm", "admin");
    const list = (await admin.get("providers", cookie)).json.items;
    expect(list.map((p: any) => p.key)).toEqual(expect.arrayContaining(["archive", "jamendo", "audius", "internetarchive"]));
    expect((await admin.patch("providers/audius", { enabled: false, priority: 5, config: { limit: 4, timeoutMs: 3000 } }, cookie)).json).toMatchObject({ enabled: false, priority: 5, config: { limit: 4, timeoutMs: 3000 } });
    expect((await admin.patch("providers/audius", { config: { limit: "abc" } }, cookie)).status).toBe(400);
    expect((await admin.patch("providers/ghost", { enabled: true }, cookie)).status).toBe(404);
  });

  it("settings: validated, persisted and never accept unknown fields", async () => {
    const cookie = await makeAdmin("adm", "admin");
    expect((await admin.put("settings/bot.branding", { name: "NewName", evil: "x" }, cookie)).json.name).toBe("NewName");
    expect((await admin.get("settings", cookie)).json["bot.branding"].name).toBe("NewName");
    expect((await admin.get("settings", cookie)).json["bot.branding"].evil).toBeUndefined();
    expect((await admin.put("settings/bot.donation", { amounts: [10, 20, "x", -5] }, cookie)).json.amounts).toEqual([10, 20]);
    expect((await admin.put("settings/bot.branding", { name: 123 }, cookie)).status).toBe(400);
    expect((await admin.put("settings/unknown.group", {}, cookie)).status).toBe(404);
  });

  it("plans: edit limits and prices with validation", async () => {
    const cookie = await makeAdmin("adm", "admin");
    const plans = (await admin.get("plans", cookie)).json.items;
    const premium = plans.find((p: any) => p.key === "premium");
    const upd = await admin.put("plans/premium", { ...premium, dailyLimit: 250, priceStars: 400 }, cookie);
    expect(upd.json).toMatchObject({ dailyLimit: 250, priceStars: 400 });
    // Premium plans may pass -1 = unlimited (the free plan stays limited, see the check below).
    const unlimited = await admin.put("plans/premium", { ...premium, dailyLimit: -1, priceStars: 400 }, cookie);
    expect(unlimited.status).toBe(200);
    expect(unlimited.json.dailyLimit).toBe(-1);
    // Out-of-range values are rejected.
    expect((await admin.put("plans/premium", { ...premium, dailyLimit: 999_999 }, cookie)).status).toBe(400);
    const free = plans.find((p: any) => p.key === "free");
    expect((await admin.put("plans/free", { ...free, dailyLimit: 1 }, cookie)).status).toBe(200);
    expect((await admin.put("plans/free", { ...free, dailyLimit: -1 }, cookie)).status).toBe(400);
    expect((await admin.put("plans/free", { ...free, priceStars: 999 }, cookie)).json.priceStars).toBe(0);
  });

  it("archive: hide, delete and duplicates listing", async () => {
    const cookie = await makeAdmin("adm", "admin");
    const t = await upsertProviderTrack({ provider: "fake", externalId: "1", title: "T", artist: "A", downloadable: true });
    const { tracks } = await import("@/db/schema");
    const h = "a".repeat(64);
    const t2 = await upsertProviderTrack({ provider: "fake", externalId: "2", title: "T2", artist: "A", downloadable: true });
    await db.update(tracks).set({ fileHash: h, filePath: `aa/${h}.mp3`, fileSize: 10 });
    expect((await admin.get("tracks/duplicates", cookie)).json.groups[0].tracks).toHaveLength(2);
    expect((await admin.patch(`tracks/${t.id}`, { hidden: true }, cookie)).json.hidden).toBe(true);
    expect((await admin.del(`tracks/${t2.id}`, cookie)).status).toBe(200);
    expect((await admin.get("tracks?archived=0", cookie)).json.total).toBe(1);
  });

  it("payments: list hides nonce, refund requires a paid payment", async () => {
    const cookie = await makeAdmin("adm", "admin");
    const u = await upsertTelegramUser({ id: 5003, first_name: "P" });
    const [p] = await db.insert(payments).values({ userId: u.id, kind: "donation", amount: 50, nonce: "n".repeat(24), status: "paid", chargeId: "ch1", paidAt: new Date() }).returning();
    const list = (await admin.get("payments", cookie)).json.items;
    expect(list[0].p.nonce).toBeUndefined();
    expect((await admin.post(`payments/${p.id}/refund`, {}, cookie)).status).toBe(200);
    expect((await admin.post(`payments/${p.id}/refund`, {}, cookie)).status).toBe(409);
  });

  it("system endpoint never leaks secrets", async () => {
    const cookie = await makeAdmin("adm", "admin");
    const r = await admin.get("system", cookie);
    expect(r.status).toBe(200);
    const body = r.text;
    expect(body).not.toContain(BOT);
    expect(body).not.toContain("test_webhook_secret_123456");
    expect(body).not.toContain("test-session-secret-value");
    expect(r.json.config.telegramBotToken).toBe(true);
    const logs = (await admin.get("logs", cookie)).text;
    expect(logs).not.toContain(BOT);
  });

  it("logs: admin actions are audited and credentials are redacted", async () => {
    const cookie = await makeAdmin("adm", "admin");
    await admin.put("settings/bot.branding", { name: "Audited" }, cookie);
    await new Promise((r) => setTimeout(r, 150));
    const items = (await admin.get("logs?category=admin", cookie)).json.items;
    expect(items.some((l: any) => l.message === "Updated settings" && l.meta.admin === "adm")).toBe(true);
    const { redact } = await import("@/lib/log");
    expect(redact({ botToken: "123:abc", password: "p", note: "ok" })).toEqual({ botToken: "[redacted]", password: "[redacted]", note: "ok" });
  });
});

describe("broadcast system", () => {
  it("delivers in batches, tracks results and handles blocked users", async () => {
    const cookie = await makeAdmin("adm", "admin");
    for (let i = 0; i < 5; i++) await upsertTelegramUser({ id: 6000 + i, first_name: `B${i}` });
    await db.update(users).set({ plan: "premium", premiumUntil: new Date(Date.now() + 1e9) }).where(eq(users.telegramId, 6000));
    tg.restore();
    tg = fakeTelegram((m, body) => (m === "sendMessage" && body.chat_id === 6003 ? { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" } : undefined));

    const draft = (await admin.post("broadcasts", { text: "<b>Hello</b>", audience: "all" }, cookie)).json;
    expect(draft.status).toBe("draft");
    expect((await admin.post(`broadcasts/${draft.id}/start`, {}, cookie)).status).toBe(200);
    for (let i = 0; i < 3; i++) await tickBroadcasts();
    const [b] = await db.select().from(broadcasts).where(eq(broadcasts.id, draft.id));
    expect(b).toMatchObject({ status: "done", total: 5, sent: 4, blocked: 1, failed: 0 });
    expect((await db.select().from(users).where(eq(users.telegramId, 6003)))[0].botBlocked).toBe(true);
    // targeted audience: premium only
    const d2 = (await admin.post("broadcasts", { text: "VIP only", audience: "premium" }, cookie)).json;
    tg.calls.length = 0;
    await admin.post(`broadcasts/${d2.id}/start`, {}, cookie);
    for (let i = 0; i < 3; i++) await tickBroadcasts();
    expect(tg.find("sendMessage").map((c) => c.body.chat_id)).toEqual([6000]);
    expect((await admin.post(`broadcasts/${d2.id}/start`, {}, cookie)).status).toBe(409);
  });

  it("preview sends only to the chosen recipient; validation errors are 400", async () => {
    const cookie = await makeAdmin("adm", "admin");
    const r = await admin.post("broadcasts/preview", { text: "test message", telegramId: 12345 }, cookie);
    expect(r.json.sentTo).toBe(12345);
    expect((await admin.post("broadcasts", { text: "x", audience: "all" }, cookie)).status).toBe(400);
    expect((await admin.post("broadcasts", { text: "long enough", audience: "nobody" }, cookie)).status).toBe(400);
  });
});

describe("scheduled broadcasts", () => {
  it("stores a future runAt and only starts when the time arrives", async () => {
    const cookie = await makeAdmin("adm", "admin");
    const future = new Date(Date.now() + 60 * 60_000).toISOString();
    const r = (await admin.post("broadcasts", { text: "scheduled hello", audience: "all", runAt: future }, cookie)).json;
    expect(r.status).toBe("draft");
    expect(r.runAt).toBeTruthy();
    // ticks do not start a scheduled broadcast yet
    for (let i = 0; i < 2; i++) await tickBroadcasts();
    const [b] = await db.select().from(broadcasts).where(eq(broadcasts.id, r.id));
    expect(b.status).toBe("draft");
  });

  it("rejects runAts too close or too far in the future", async () => {
    const cookie = await makeAdmin("adm", "admin");
    const next30s = new Date(Date.now() + 30_000).toISOString();
    const next8d = new Date(Date.now() + 8 * 24 * 3600_000).toISOString();
    expect((await admin.post("broadcasts", { text: "too soon", audience: "all", runAt: next30s }, cookie)).status).toBe(400);
    expect((await admin.post("broadcasts", { text: "too far", audience: "all", runAt: next8d }, cookie)).status).toBe(400);
  });

  it("auto-starts scheduled drafts whose runAt has arrived", async () => {
    const cookie = await makeAdmin("adm", "admin");
    const [row] = await db
      .insert(broadcasts)
      .values({ text: "due now", audience: "all", runAt: new Date(Date.now() - 1000) })
      .returning();
    tg.restore();
    tg = fakeTelegram(() => undefined);
    await tickBroadcasts();
    const [b] = await db.select().from(broadcasts).where(eq(broadcasts.id, row.id));
    // the scheduled draft must have left "draft": it is either still sending or already done
    expect(b.status).not.toBe("draft");
    expect(b.runAt).toBeNull();
  });
});

describe("jobs: stuck clear + failed retry", () => {
  async function makeUserAndTrack() {
    const u = await upsertTelegramUser({ id: 8001, first_name: "Job" });
    const t = await upsertProviderTrack({
      provider: "jamendo",
      externalId: "retry-track-1",
      title: "Retry track",
      artist: "Retry artist",
      durationSec: 120,
      artworkUrl: null,
      album: null,
      license: "CC0",
      downloadable: true,
      sourceUrl: "https://example.test/retry",
      licenseUrl: null,
      sourceQuality: "MP3",
    });
    return { u, t };
  }

  it("clear-stuck fails only processing jobs with a dead heartbeat", async () => {
    const cookie = await makeAdmin("adm", "admin");
    await upsertTelegramUser({ id: 8002, first_name: "Stuck" });
    const [t] = await db.insert(tracks).values({ provider: "jamendo", externalId: "stuck-1", title: "Stuck", artist: "Stuck", downloadable: true }).returning();
    const [j1] = await db.insert(downloads).values({ userId: (await db.select().from(users).where(eq(users.telegramId, 8002)))[0].id, trackId: t.id, status: "processing", heartbeatAt: new Date(Date.now() - 3600_000) }).returning();
    const [j2] = await db.insert(downloads).values({ userId: (await db.select().from(users).where(eq(users.telegramId, 8002)))[0].id, trackId: t.id, status: "processing", heartbeatAt: new Date() }).returning();

    expect((await admin.post("downloads/clear-stuck", { confirm: "WRONG" }, cookie)).status).toBe(400);
    const r = await admin.post("downloads/clear-stuck", { confirm: "CLEAR" }, cookie);
    expect(r.status).toBe(200);
    expect(r.json.cleared).toBe(1);
    expect((await db.select().from(downloads).where(eq(downloads.id, j1.id)))[0].status).toBe("failed");
    expect((await db.select().from(downloads).where(eq(downloads.id, j2.id)))[0].status).toBe("processing");
  });

  it("retries a failed job as a fresh queued job through the same gates", async () => {
    const cookie = await makeAdmin("adm", "admin");
    const { u, t } = await makeUserAndTrack();
    const [j] = await db.insert(downloads).values({ userId: u.id, trackId: t.id, status: "failed", stage: "failed", quality: "original", error: "boom" }).returning();
    expect((await admin.post(`downloads/${j.id}/retry`, {}, cookie)).status).toBe(200);
    const rows = await db.select().from(downloads).where(eq(downloads.userId, u.id)).orderBy(desc(downloads.id));
    expect(rows).toHaveLength(2); // old failed row is never rewritten
    expect(rows[0].status).toBe("queued");
    expect(rows[0].trackId).toBe(t.id);
    // only failed jobs can be retried
    expect((await admin.post(`downloads/${j.id}/retry`, {}, cookie)).status).toBe(409);
  });
});

describe("users: free filter", () => {
  it("filter=free returns only free-plan users", async () => {
    const cookie = await makeAdmin("adm", "admin");
    const free = await upsertTelegramUser({ id: 8101, first_name: "FreeUser" });
    const prem = await upsertTelegramUser({ id: 8102, first_name: "PremUser" });
    await db.update(users).set({ plan: "premium", premiumUntil: new Date(Date.now() + 1e9) }).where(eq(users.id, prem.id));

    const all = await admin.get("users?filter=free", cookie);
    expect(all.json.total).toBe(1);
    expect(all.json.items.map((u: { id: number }) => u.id)).toContain(free.id);
    expect(all.json.items.map((u: { id: number }) => u.id)).not.toContain(prem.id);
  });
});

/* ------------------------------------------------------------- Mini App */
function initData(user: object, token = BOT, authDate = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams({ auth_date: String(authDate), user: JSON.stringify(user) });
  const dcs = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort().join("\n");
  params.set("hash", crypto.createHmac("sha256", crypto.createHmac("sha256", "WebAppData").update(token).digest()).update(dcs).digest("hex"));
  return params.toString();
}
const mini = {
  get: (p: string, token?: string) => call(MGET, "miniapp", "GET", p, { token }),
  post: (p: string, body: unknown, token?: string) => call(MPOST, "miniapp", "POST", p, { body, token }),
  patch: (p: string, body: unknown, token?: string) => call(MPATCH, "miniapp", "PATCH", p, { body, token }),
};
async function login(id: number) {
  const r = await mini.post("auth", { initData: initData({ id, first_name: `M${id}`, username: `m${id}` }) });
  expect(r.status).toBe(200);
  return r.json.token as string;
}

describe("Mini App API", () => {
  it("authenticates with valid initData only", async () => {
    const ok = await mini.post("auth", { initData: initData({ id: 7001, first_name: "Mia" }) });
    expect(ok.status).toBe(200);
    expect(ok.json.user.name).toBe("Mia");
    expect((await mini.get("me", ok.json.token)).json.plan).toBe("free");
    expect((await mini.post("auth", { initData: initData({ id: 7001 }, "999:wrong") })).status).toBe(401);
    expect((await mini.post("auth", { initData: initData({ id: 7001 }, BOT, 1000) })).status).toBe(401);
    expect((await mini.post("auth", { initData: "garbage" })).status).toBe(401);
  });

  it("requires a valid token for everything else", async () => {
    expect((await mini.get("me")).status).toBe(401);
    expect((await mini.get("me", "a.b")).status).toBe(401);
    expect((await mini.get("home", "forged")).status).toBe(401);
    // an admin-cookie style token must not work as a mini token
    const { signToken } = await import("@/lib/security");
    expect((await mini.get("me", signToken({ aid: 1, k: "admin" }, 60))).status).toBe(401);
  });

  it("guest mode works and can be disabled by admins", async () => {
    const g = await mini.post("auth", {});
    expect(g.status).toBe(200);
    expect(g.json.mode).toBe("guest");
    expect(g.json.user.isGuest).toBe(true);
    expect((await mini.get("me", g.json.token)).json.canReceiveInTelegram).toBe(false);
    const { setSetting } = await import("@/lib/settings");
    await setSetting("app.features", { allowWebGuest: false });
    expect((await mini.post("auth", {})).status).toBe(403);
  });

  it("config endpoint is public and secret-free", async () => {
    const r = await mini.get("config");
    expect(r.status).toBe(200);
    expect(r.json.plans.map((p: any) => p.key)).toEqual(["free", "premium"]);
    expect(r.text).not.toContain(BOT);
  });

  it("search validates input; results never leak file paths", async () => {
    const token = await login(7002);
    await upsertProviderTrack({ provider: "fake", externalId: "1", title: "Findable", artist: "A", downloadable: true });
    expect((await mini.get("search?q=a", token)).status).toBe(400);
    const r = await mini.get("search?q=findable", token);
    expect(r.status).toBe(200);
    expect(r.json.results[0].title).toBe("Findable");
    expect(r.text).not.toContain("filePath");
    expect(r.text).not.toContain("fileHash");
  });

  it("download lifecycle: create, poll, ownership, cancel", async () => {
    const t1 = await login(7003);
    const t2 = await login(7004);
    const track = await upsertProviderTrack({ provider: "fake", externalId: "d", title: "D", artist: "A", downloadable: true });
    const locked = await upsertProviderTrack({ provider: "fake", externalId: "l", title: "L", artist: "A", downloadable: false });
    expect((await mini.post("downloads", { trackId: locked.id }, t1)).status).toBe(422);
    const created = await mini.post("downloads", { trackId: track.id, quality: "128" }, t1);
    expect(created.status).toBe(200);
    expect(created.json.status).toBe("queued");
    const id = created.json.id;
    expect((await mini.get(`downloads/${id}`, t1)).json.position).toBe(1);
    expect((await mini.get(`downloads/${id}`, t2)).status).toBe(404); // not yours
    expect((await mini.post(`downloads/${id}/cancel`, {}, t2)).status).toBe(409);
    expect((await mini.get(`file/${id}`, t1)).status).toBe(404); // not finished
    expect((await mini.post(`downloads/${id}/cancel`, {}, t1)).status).toBe(200);
    expect((await db.select().from(downloads).where(eq(downloads.id, id)))[0].status).toBe("cancelled");
    expect((await mini.post("downloads", { trackId: "abc" }, t1)).status).toBe(400);
    expect((await mini.post("downloads", { trackId: 99999 }, t1)).status).toBe(404);
    expect((await mini.post("downloads", { trackId: track.id, quality: "999" }, t1)).status).toBe(400);
  });

  it("favorites toggle and list", async () => {
    const token = await login(7005);
    const track = await upsertProviderTrack({ provider: "fake", externalId: "fav", title: "Fav", artist: "A", downloadable: true });
    expect((await mini.post(`favorites/${track.id}`, {}, token)).json.favorite).toBe(true);
    expect((await mini.get("favorites", token)).json.items).toHaveLength(1);
    expect((await mini.post(`favorites/${track.id}`, {}, token)).json.favorite).toBe(false);
    expect((await mini.post("favorites/9999", {}, token)).status).toBe(404);
  });

  it("settings: quality is validated against the plan", async () => {
    const token = await login(7006);
    expect((await mini.patch("me", { quality: "192" }, token)).json.quality).toBe("192");
    expect((await mini.patch("me", { quality: "320" }, token)).status).toBe(403); // free plan max 192
    expect((await mini.patch("me", { quality: "bogus" }, token)).status).toBe(400);
  });

  it("payments: invoice links are created server-side; guests cannot pay", async () => {
    const token = await login(7007);
    const r = await mini.post("invoice", { kind: "premium", plan: "premium" }, token);
    expect(r.json.link).toContain("t.me");
    const call = tg.find("createInvoiceLink").at(-1)!.body;
    expect(call).toMatchObject({ currency: "XTR", provider_token: "" });
    expect((await db.select().from(payments))[0].status).toBe("pending"); // nothing activated by the client
    expect((await mini.get("me", token)).json.plan).toBe("free");
    expect((await mini.post("invoice", { kind: "premium", plan: "free" }, token)).status).toBe(422);
    expect((await mini.post("invoice", { kind: "donation", amount: 3 }, token)).status).toBe(422);
    const guest = await mini.post("auth", {});
    expect((await mini.post("invoice", { kind: "premium", plan: "premium" }, guest.json.token)).status).toBe(400);
  });

  it("support messages are rate limited and forwarded to admins", async () => {
    const token = await login(7008);
    expect((await mini.post("support", { message: "hi" }, token)).status).toBe(400);
    expect((await mini.post("support", { message: "I need help with premium" }, token)).status).toBe(200);
    expect(tg.find("sendMessage").at(-1)!.body.chat_id).toBe(999001);
  });
});

/* -------------------------------------------------------------- webhook */
describe("Telegram webhook", () => {
  const send = (headers: Record<string, string>, body: unknown = { update_id: 1, message: { message_id: 1, from: { id: 8001, first_name: "W" }, chat: { id: 8001, type: "private" }, text: "/help" } }) =>
    WEBHOOK(new Request("http://app.test/api/telegram/webhook", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }));

  it("rejects missing or wrong secret and does nothing", async () => {
    expect((await send({})).status).toBe(403);
    expect((await send({ "x-telegram-bot-api-secret-token": "nope" })).status).toBe(403);
    expect(tg.calls).toHaveLength(0);
    expect(await db.select().from(users)).toHaveLength(0);
  });
  it("accepts the right secret and processes the update", async () => {
    const r = await send({ "x-telegram-bot-api-secret-token": "test_webhook_secret_123456" });
    expect(r.status).toBe(200);
    expect(tg.find("sendMessage")).toHaveLength(1);
  });
  it("validates payload shape", async () => {
    const h = { "x-telegram-bot-api-secret-token": "test_webhook_secret_123456" };
    expect((await send(h, "not json")).status).toBe(400);
    expect((await send(h, { hello: 1 })).status).toBe(400);
  });
  it("refuses to run when the secret is not configured", async () => {
    const prev = process.env.TELEGRAM_WEBHOOK_SECRET;
    process.env.TELEGRAM_WEBHOOK_SECRET = "";
    expect((await send({ "x-telegram-bot-api-secret-token": "" })).status).toBe(503);
    process.env.TELEGRAM_WEBHOOK_SECRET = prev;
  });
});

describe("health", () => {
  it("reports db status without secrets", async () => {
    const r = await HEALTH();
    const body = await r.text();
    expect(r.status).toBe(200);
    expect(JSON.parse(body).ok).toBe(true);
    expect(body).not.toContain(BOT);
  });
});
