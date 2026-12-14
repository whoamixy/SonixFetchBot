import crypto from "node:crypto";
import path from "node:path";
import { cfg } from "./config";

/* ---------- password hashing (scrypt) ---------- */

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), expected.length, { N: 16384, r: 8, p: 1 });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/* ---------- signed tokens (admin sessions, mini app sessions) ---------- */

function signingKey(): string {
  const c = cfg();
  if (c.sessionSecret) return c.sessionSecret;
  // Fallback derived from other secrets so multi-process deployments agree.
  // Set SESSION_SECRET in production (documented in CONFIGURATION.md).
  return crypto.createHash("sha256").update(`md-fallback|${process.env.DATABASE_URL ?? ""}|${c.botToken}`).digest("hex");
}

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");

export function signToken(payload: Record<string, unknown>, ttlSec: number, now = Date.now()): string {
  const body = b64u(JSON.stringify({ ...payload, exp: Math.floor(now / 1000) + ttlSec }));
  const sig = crypto.createHmac("sha256", signingKey()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyToken<T extends Record<string, unknown> = Record<string, unknown>>(
  token: string | null | undefined,
  now = Date.now(),
): (T & { exp: number }) | null {
  if (!token || token.length > 2048) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = crypto.createHmac("sha256", signingKey()).update(body).digest("base64url");
  if (!safeEqual(sig, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (typeof payload.exp !== "number" || payload.exp * 1000 < now) return null;
    return payload;
  } catch {
    return null;
  }
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/* ---------- Telegram Web App initData verification ---------- */

export interface InitDataUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

/**
 * Verifies Telegram Mini App initData per
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
export function verifyInitData(
  initData: string,
  botToken: string,
  maxAgeSec = 24 * 3600,
  now = Date.now(),
): { user: InitDataUser; authDate: number } | null {
  if (!initData || !botToken || initData.length > 8192) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");
  const dcs = [...params.entries()]
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  const computed = crypto.createHmac("sha256", secret).update(dcs).digest("hex");
  if (!safeEqual(computed, hash)) return null;
  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || now / 1000 - authDate > maxAgeSec || authDate - now / 1000 > 300) return null;
  try {
    const user = JSON.parse(params.get("user") || "");
    if (!user || typeof user.id !== "number") return null;
    return { user, authDate };
  } catch {
    return null;
  }
}

/* ---------- rate limiting (in-process sliding window) ---------- */

const buckets = new Map<string, number[]>();

export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): { ok: boolean; retryAfterSec: number } {
  const arr = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= limit) {
    buckets.set(key, arr);
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((arr[0] + windowMs - now) / 1000)) };
  }
  arr.push(now);
  buckets.set(key, arr);
  if (buckets.size > 20000) {
    for (const [k, v] of buckets) if (!v.length || now - v[v.length - 1] > 3600_000) buckets.delete(k);
  }
  return { ok: true, retryAfterSec: 0 };
}

export function resetRateLimits() {
  buckets.clear();
}

export function clientIp(req: Request): string {
  const xf = req.headers.get("x-forwarded-for");
  return (xf ? xf.split(",")[0].trim() : req.headers.get("x-real-ip")) || "unknown";
}

/* ---------- CSRF (Origin check for cookie-authenticated mutating requests) ---------- */

export function originAllowed(req: Request): boolean {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return true;
  const origin = req.headers.get("origin");
  if (!origin) return true; // non-browser clients; cookie is SameSite=Strict regardless
  try {
    const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/* ---------- path safety ---------- */

/** Joins parts under base and guarantees the result stays inside base. */
export function safeJoin(base: string, ...parts: string[]): string {
  const root = path.resolve(base);
  const full = path.resolve(root, ...parts);
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error("Path traversal blocked");
  return full;
}

export function sanitizeFilename(name: string, maxLen = 120): string {
  const cleaned = name
    .normalize("NFKD")
    .replace(/[\u0000-\u001f<>:"/\\|?*\u007f]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^\.+/, "")
    .trim();
  return (cleaned || "track").slice(0, maxLen);
}

/* ---------- output escaping ---------- */

export function escHtml(s: unknown): string {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Only allow http(s) URLs to be rendered as links/images. */
export function safeUrl(u: unknown): string | null {
  if (typeof u !== "string") return null;
  try {
    const p = new URL(u);
    return p.protocol === "https:" || p.protocol === "http:" ? p.toString() : null;
  } catch {
    return null;
  }
}

/* ---------- SSRF URL guard ---------- */

const BLOCKED_HOSTNAMES = new Set(["localhost", "metadata.google.internal"]);
const BLOCKED_HOST_SUFFIX = [".localhost", ".local", ".internal", ".home", ".lan", ".azure.internal", ".corp"];

/**
 * True when the host string (before DNS resolution) is clearly a non-public address.
 * DNS answers are NOT re-checked at fetch time — note that hostname-based filtering
 * cannot fully defeat DNS rebinding; the byte/validation checks downstream (size caps,
 * magic bytes, metadata detection) are what keep a wrong-host body from being
 * archived or delivered.
 */
export function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (BLOCKED_HOSTNAMES.has(h)) return true;
  if (BLOCKED_HOST_SUFFIX.some((s) => h.endsWith(s))) return true;
  // IPv4 literal: 0/8, 10/8, 127/8, 169.254/16, 172.16/12, 192.168/16, 192.0.0/24, 198.18/15
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    return false;
  }
  // IPv6 literal (rough check): loopback, link-local, unique-local, mapped IPv4-private
  if (h.includes(":")) {
    if (h === "::1" || h.startsWith("::ffff:0:")) return true;
    if (h.startsWith("fe80") || h.startsWith("fe90") || h.startsWith("fe00")) return true; // link-local fe80::/10
    if (h.startsWith("fc") || h.startsWith("fd")) return true; // unique-local fc00::/7
    const mapped = /^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
    if (mapped) return isPrivateHost(`${mapped[1]}.${mapped[2]}.${mapped[3]}.${mapped[4]}`);
  }
  return false;
}

/** True when private/loopback hosts are allowed (tests + explicit opt-in only). */
export function privateHostsAllowed(): boolean {
  return process.env.SSRF_ALLOW_PRIVATE === "true" || process.env.NODE_ENV === "test";
}

/**
 * Validates a remote URL before any network use: scheme allow-list, private-host
 * block (unless explicitly allowed), credential-bearing-URL refusal.
 * Throws Error with a generic message; never echoes the URL.
 */
export function assertFileUrlAllowed(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("URL is invalid");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Unsupported URL scheme");
  if (u.username || u.password) throw new Error("Credential-bearing URLs are not allowed");
  if (!privateHostsAllowed() && isPrivateHost(u.hostname)) throw new Error("Download host is not allowed");
  return u;
}
