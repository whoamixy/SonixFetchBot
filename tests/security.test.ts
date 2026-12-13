import crypto from "node:crypto";
import { describe, expect, it, beforeEach } from "vitest";
import { escHtml, hashPassword, originAllowed, rateLimit, resetRateLimits, safeJoin, safeUrl, sanitizeFilename, signToken, verifyInitData, verifyPassword, verifyToken } from "@/lib/security";

const BOT = "123456:TEST-TOKEN-NOT-REAL";

function makeInitData(user: object, opts: { token?: string; authDate?: number } = {}) {
  const params = new URLSearchParams({ auth_date: String(opts.authDate ?? Math.floor(Date.now() / 1000)), query_id: "AAH", user: JSON.stringify(user) });
  const dcs = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort().join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(opts.token ?? BOT).digest();
  params.set("hash", crypto.createHmac("sha256", secret).update(dcs).digest("hex"));
  return params.toString();
}

describe("password hashing", () => {
  it("verifies the right password and rejects wrong ones", () => {
    const h = hashPassword("correct horse battery");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(verifyPassword("correct horse battery", h)).toBe(true);
    expect(verifyPassword("wrong", h)).toBe(false);
    expect(verifyPassword("x", "garbage")).toBe(false);
  });
  it("uses a unique salt", () => expect(hashPassword("a")).not.toBe(hashPassword("a")));
});

describe("signed tokens", () => {
  it("round-trips and expires", () => {
    const t = signToken({ uid: 5 }, 60);
    expect(verifyToken<{ uid: number }>(t)?.uid).toBe(5);
    expect(verifyToken(t, Date.now() + 61_000)).toBeNull();
  });
  it("rejects tampering", () => {
    const t = signToken({ uid: 5 }, 60);
    const [body, sig] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ uid: 1, exp: 9999999999 })).toString("base64url");
    expect(verifyToken(`${forged}.${sig}`)).toBeNull();
    expect(verifyToken(`${body}.AAAA`)).toBeNull();
    expect(verifyToken(null)).toBeNull();
  });
});

describe("Telegram initData verification", () => {
  const user = { id: 42, first_name: "Ann" };
  it("accepts a correctly signed payload", () => {
    expect(verifyInitData(makeInitData(user), BOT)?.user.id).toBe(42);
  });
  it("rejects a wrong bot token / tampered data / missing hash", () => {
    expect(verifyInitData(makeInitData(user, { token: "999:other" }), BOT)).toBeNull();
    const tampered = makeInitData(user).replace("Ann", "Eve");
    expect(verifyInitData(tampered, BOT)).toBeNull();
    expect(verifyInitData("auth_date=1&user=%7B%7D", BOT)).toBeNull();
    expect(verifyInitData("", BOT)).toBeNull();
  });
  it("rejects expired data", () => {
    const old = makeInitData(user, { authDate: Math.floor(Date.now() / 1000) - 3 * 86400 });
    expect(verifyInitData(old, BOT)).toBeNull();
  });
});

describe("rate limiter", () => {
  beforeEach(() => resetRateLimits());
  it("blocks after the limit and recovers after the window", () => {
    for (let i = 0; i < 3; i++) expect(rateLimit("k", 3, 1000, 0).ok).toBe(true);
    const r = rateLimit("k", 3, 1000, 10);
    expect(r.ok).toBe(false);
    expect(r.retryAfterSec).toBeGreaterThan(0);
    expect(rateLimit("k", 3, 1000, 1500).ok).toBe(true);
  });
  it("is per key", () => {
    rateLimit("a", 1, 1000, 0);
    expect(rateLimit("b", 1, 1000, 0).ok).toBe(true);
  });
});

describe("path & output safety", () => {
  it("blocks path traversal", () => {
    expect(() => safeJoin("/data/archive", "../etc/passwd")).toThrow();
    expect(() => safeJoin("/data/archive", "ab/../../x")).toThrow();
    expect(safeJoin("/data/archive", "ab/cd.mp3")).toBe("/data/archive/ab/cd.mp3");
  });
  it("sanitises filenames", () => {
    expect(sanitizeFilename("../../a/b:c*?.mp3")).not.toMatch(/[\\/:*?]/);
    expect(sanitizeFilename("")).toBe("track");
  });
  it("escapes HTML and filters unsafe URLs", () => {
    expect(escHtml("<script>&")).toBe("&lt;script&gt;&amp;");
    expect(safeUrl("javascript:alert(1)")).toBeNull();
    expect(safeUrl("https://a.example/x")).toBe("https://a.example/x");
  });
  it("CSRF: rejects cross-origin mutating requests", () => {
    const mk = (origin: string | null, method = "POST") => new Request("http://app.test/api/admin/x", { method, headers: { host: "app.test", ...(origin ? { origin } : {}) } });
    expect(originAllowed(mk("http://app.test"))).toBe(true);
    expect(originAllowed(mk("http://evil.test"))).toBe(false);
    expect(originAllowed(mk("http://evil.test", "GET"))).toBe(true);
  });
});
