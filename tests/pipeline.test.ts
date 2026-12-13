import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { db } from "@/db";
import { downloads, plans, tracks, users } from "@/db/schema";
import { cfg } from "@/lib/config";
import { cancelDownload, enqueueDownload } from "@/services/downloads";
import { upsertProviderTrack } from "@/services/tracks";
import { upsertTelegramUser } from "@/services/users";
import { claimJob, recoverStaleJobs } from "@/worker/queue";
import { processJob } from "@/worker/processor";
import { serveFile } from "@/server/files";
import { fakeTelegram, freshDb, makeWav, serve } from "./helpers";

const state = vi.hoisted(() => ({ url: "", hits: 0 }));

vi.mock("@/providers/registry", async (orig) => {
  const actual = await orig<typeof import("@/providers/registry")>();
  const fake = {
    key: "fake",
    name: "Fake",
    description: "",
    capabilities: { search: true, metadata: true, artwork: false, preview: false, fullAudio: true, download: true },
    isConfigured: () => true,
    search: async () => [],
    getTrack: async () => null,
    resolveDownload: async () => ({ url: state.url, format: "wav", license: "CC0" }),
  };
  return { ...actual, getAdapter: (k: string) => (k === "fake" ? fake : actual.getAdapter(k)) };
});

let server: Awaited<ReturnType<typeof serve>>;
let wav = makeWav(6);
let mode: "ok" | "flaky" | "slow" | "big" = "ok";

beforeEach(async () => {
  await freshDb();
  state.hits = 0;
  mode = "ok";
  wav = makeWav(6);
  server = await serve((_q, res) => {
    state.hits++;
    if (mode === "flaky" && state.hits === 1) {
      res.writeHead(503);
      return res.end();
    }
    if (mode === "slow") {
      res.writeHead(200, { "content-type": "audio/wav", "content-length": wav.length });
      res.write(wav.subarray(0, 1000));
      return; // never completes → must be cancelled
    }
    const body = mode === "big" ? makeWav(130) : wav;
    res.writeHead(200, { "content-type": "audio/wav", "content-length": body.length });
    res.end(body);
  });
  state.url = `${server.url}/a.wav`;
});
afterEach(async () => {
  await server.close();
});

const mkUser = (id: number) => upsertTelegramUser({ id, first_name: `U${id}` });
const mkTrack = (ext: string, extra: Partial<Parameters<typeof upsertProviderTrack>[0]> = {}) =>
  upsertProviderTrack({ provider: "fake", externalId: ext, title: `Song ${ext}`, artist: "Artist", downloadable: true, license: "CC0", ...extra });

async function runOne() {
  const job = await claimJob();
  expect(job).not.toBeNull();
  await processJob(job!);
  return (await db.select().from(downloads).where(eq(downloads.id, job!.id)))[0];
}

describe("end-to-end download pipeline", () => {
  it("downloads, validates, archives and completes a job; cleans temp files", async () => {
    const u = await mkUser(1001);
    const t = await mkTrack("1");
    const r = await enqueueDownload({ user: u, track: t, quality: "original", source: "miniapp" });
    expect(r.ok).toBe(true);
    const job = await runOne();
    expect(job.status).toBe("done");
    expect(job.progress).toBe(100);
    const [row] = await db.select().from(tracks).where(eq(tracks.id, t.id));
    expect(row.fileHash).toMatch(/^[a-f0-9]{64}$/);
    expect(row.downloadCount).toBe(1);
    expect(row.fileFormat).toBe("wav");
    expect(fs.existsSync(path.join(cfg().storageDir, row.filePath!))).toBe(true);
    const leftovers = fs.existsSync(cfg().tmpDir) ? fs.readdirSync(cfg().tmpDir).filter((f) => f.endsWith(".part")) : [];
    expect(leftovers).toEqual([]);
  });

  it("serves the second request from the archive without hitting the provider", async () => {
    const t = await mkTrack("1");
    await enqueueDownload({ user: await mkUser(1001), track: t, source: "miniapp" });
    await runOne();
    expect(state.hits).toBe(1);
    await enqueueDownload({ user: await mkUser(1002), track: (await db.select().from(tracks).where(eq(tracks.id, t.id)))[0], source: "miniapp" });
    const job = await runOne();
    expect(job.status).toBe("done");
    expect(state.hits).toBe(1);
  });

  it("deduplicates identical audio across different track records", async () => {
    const u = await mkUser(1001);
    const a = await mkTrack("1");
    const b = await mkTrack("2");
    await enqueueDownload({ user: u, track: a, source: "miniapp" });
    await runOne();
    await enqueueDownload({ user: u, track: b, source: "miniapp" });
    await runOne();
    const [ra] = await db.select().from(tracks).where(eq(tracks.id, a.id));
    const [rb] = await db.select().from(tracks).where(eq(tracks.id, b.id));
    expect(ra.fileHash).toBe(rb.fileHash);
    expect(ra.filePath).toBe(rb.filePath);
    const files = fs.readdirSync(path.join(cfg().storageDir, ra.filePath!.split("/")[0]));
    expect(files).toHaveLength(1);
  });

  it("fails permanently (no retry) when the file exceeds the plan limit", async () => {
    mode = "big";
    await db.update(plans).set({ maxFileMb: 1 }).where(eq(plans.key, "free"));
    const { clearPlanCache } = await import("@/services/users");
    clearPlanCache();
    await enqueueDownload({ user: await mkUser(1001), track: await mkTrack("1"), source: "miniapp" });
    const job = await runOne();
    expect(job.status).toBe("failed");
    expect(job.error).toMatch(/plan limit/);
    expect(job.attempts).toBe(1);
  });

  it("retries transient provider errors with backoff, then succeeds", async () => {
    mode = "flaky";
    await enqueueDownload({ user: await mkUser(1001), track: await mkTrack("1"), source: "miniapp" });
    const first = await runOne();
    expect(first.status).toBe("queued");
    expect(first.stage).toBe("retrying");
    expect(first.runAfter.getTime()).toBeGreaterThan(Date.now());
    expect(await claimJob()).toBeNull(); // not runnable until backoff elapsed
    await db.update(downloads).set({ runAfter: new Date() }).where(eq(downloads.id, first.id));
    const second = await runOne();
    expect(second.status).toBe("done");
    expect(second.attempts).toBe(2);
  });

  it("gives up after max attempts", async () => {
    mode = "flaky";
    state.url = "http://127.0.0.1:1/unreachable.wav";
    await enqueueDownload({ user: await mkUser(1001), track: await mkTrack("1"), source: "miniapp" });
    await db.update(downloads).set({ maxAttempts: 1 });
    const job = await runOne();
    expect(job.status).toBe("failed");
  });

  it("can be cancelled mid-download and leaves nothing behind", async () => {
    mode = "slow";
    const t = await mkTrack("1");
    const r = await enqueueDownload({ user: await mkUser(1001), track: t, source: "miniapp" });
    if (!r.ok) throw new Error("enqueue failed");
    const claimed = await claimJob();
    const p = processJob(claimed!);
    await new Promise((res) => setTimeout(res, 400));
    expect(await cancelDownload(r.job.id)).not.toBeNull();
    await p;
    const [job] = await db.select().from(downloads).where(eq(downloads.id, r.job.id));
    expect(job.status).toBe("cancelled");
    const [row] = await db.select().from(tracks).where(eq(tracks.id, t.id));
    expect(row.fileHash).toBeNull();
  }, 15000);

  it("delivers to Telegram via upload, then re-uses the cached file_id", async () => {
    const tg = fakeTelegram();
    const u = await mkUser(1001);
    const t = await mkTrack("1");
    await enqueueDownload({ user: u, track: t, source: "bot", chatId: 1001, statusMessageId: 55 });
    await runOne();
    const first = tg.find("sendAudio");
    expect(first).toHaveLength(1);
    expect(first[0].isForm).toBe(true);
    expect(first[0].body.performer).toBe("Artist");
    expect(first[0].body.caption).toContain("CC0");
    expect(tg.find("editMessageText").length).toBeGreaterThan(0);
    const [row] = await db.select().from(tracks).where(eq(tracks.id, t.id));
    expect(row.telegramFileId).toBe("FILE_ID_1");

    await enqueueDownload({ user: await mkUser(1002), track: row, source: "bot", chatId: 1002, statusMessageId: 56 });
    await runOne();
    const second = tg.find("sendAudio")[1];
    expect(second.isForm).toBe(false);
    expect(second.body.audio).toBe("FILE_ID_1");
    tg.restore();
  });
});

describe("download permissions & limits", () => {
  it("rejects non-downloadable tracks and restricted users", async () => {
    const u = await mkUser(1001);
    const locked = await mkTrack("x", { downloadable: false });
    expect(await enqueueDownload({ user: u, track: locked, source: "bot" })).toMatchObject({ ok: false, code: "not_downloadable" });
    const [bad] = await db.update(users).set({ status: "restricted" }).where(eq(users.id, u.id)).returning();
    expect(await enqueueDownload({ user: bad, track: await mkTrack("1"), source: "bot" })).toMatchObject({ ok: false, code: "restricted" });
  });

  it("enforces the daily limit and per-user override", async () => {
    const [u] = await db.update(users).set({ customDailyLimit: 1 }).where(eq(users.id, (await mkUser(1001)).id)).returning();
    const a = await enqueueDownload({ user: u, track: await mkTrack("1"), source: "miniapp" });
    expect(a.ok).toBe(true);
    await runOne();
    expect(await enqueueDownload({ user: u, track: await mkTrack("2"), source: "miniapp" })).toMatchObject({ ok: false, code: "daily_limit" });
  });

  it("enforces concurrency and is idempotent for the same track", async () => {
    const u = await mkUser(1001);
    const a = await enqueueDownload({ user: u, track: await mkTrack("1"), source: "miniapp" });
    const again = await enqueueDownload({ user: u, track: await mkTrack("1"), source: "miniapp" });
    expect(again).toMatchObject({ ok: true, existing: true });
    if (a.ok && again.ok) expect(again.job.id).toBe(a.job.id);
    expect(await enqueueDownload({ user: u, track: await mkTrack("2"), source: "miniapp" })).toMatchObject({ ok: false, code: "busy" });
  });
});

describe("queue", () => {
  it("never hands the same job to two workers (SKIP LOCKED)", async () => {
    const u = await mkUser(1001);
    const ids: number[] = [];
    for (let i = 0; i < 4; i++) {
      const [j] = await db.insert(downloads).values({ userId: u.id, trackId: (await mkTrack(String(i))).id }).returning();
      ids.push(j.id);
    }
    const claimed = await Promise.all(Array.from({ length: 8 }, () => claimJob()));
    const got = claimed.filter(Boolean).map((j) => j!.id);
    expect(got.sort()).toEqual(ids.sort());
    expect(new Set(got).size).toBe(4);
  });

  it("processes higher priority (premium) jobs first", async () => {
    const a = await mkUser(1001);
    const b = await mkUser(1002);
    const t = await mkTrack("1");
    const [low] = await db.insert(downloads).values({ userId: a.id, trackId: t.id, priority: 0 }).returning();
    const [high] = await db.insert(downloads).values({ userId: b.id, trackId: t.id, priority: 10 }).returning();
    expect((await claimJob())!.id).toBe(high.id);
    expect((await claimJob())!.id).toBe(low.id);
  });

  it("recovers jobs from a crashed worker", async () => {
    const u = await mkUser(1001);
    const t = await mkTrack("1");
    const [j] = await db.insert(downloads).values({ userId: u.id, trackId: t.id, status: "processing", attempts: 1, heartbeatAt: new Date(Date.now() - 600_000) }).returning();
    expect(await recoverStaleJobs()).toBe(1);
    const [after] = await db.select().from(downloads).where(eq(downloads.id, j.id));
    expect(after.status).toBe("queued");
  });
});

describe("serveFile (range support)", () => {
  it("serves full, partial and invalid ranges", async () => {
    const f = path.join(cfg().tmpDir, "range.bin");
    fs.mkdirSync(cfg().tmpDir, { recursive: true });
    fs.writeFileSync(f, Buffer.from("0123456789"));
    const full = await serveFile(new Request("http://x/"), f, "audio/mpeg");
    expect(full.status).toBe(200);
    expect(await full.text()).toBe("0123456789");
    const part = await serveFile(new Request("http://x/", { headers: { range: "bytes=2-4" } }), f, "audio/mpeg");
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 2-4/10");
    expect(await part.text()).toBe("234");
    expect((await serveFile(new Request("http://x/", { headers: { range: "bytes=50-60" } }), f, "audio/mpeg")).status).toBe(416);
    expect((await serveFile(new Request("http://x/"), f + ".missing", "audio/mpeg")).status).toBe(404);
  });
});
