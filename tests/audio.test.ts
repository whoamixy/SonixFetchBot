import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AudioValidationError, detectAudioFormat, hashFile, validateAudioFile } from "@/services/audio";
import { LocalStorage } from "@/services/storage";
import { CancelledError, downloadToFile, PermanentError } from "@/worker/processor";
import { makeWav, serve } from "./helpers";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "md-audio-"));

describe("format detection", () => {
  it("detects by magic bytes", () => {
    expect(detectAudioFormat(Buffer.from("ID3\x04\x00\x00\x00\x00\x00\x00\x00\x00"))?.format).toBe("mp3");
    expect(detectAudioFormat(Buffer.from("fLaC\x00\x00\x00\x22\x00\x00\x00\x00"))?.format).toBe("flac");
    expect(detectAudioFormat(Buffer.from("OggS\x00\x02\x00\x00\x00\x00\x00\x00"))?.format).toBe("ogg");
    expect(detectAudioFormat(makeWav(1).subarray(0, 16))?.format).toBe("wav");
    expect(detectAudioFormat(Buffer.from("\x00\x00\x00\x20ftypM4A \x00\x00\x00\x00"))?.format).toBe("m4a");
  });
  it("rejects HTML/text/short buffers", () => {
    expect(detectAudioFormat(Buffer.from("<!DOCTYPE html><html>"))).toBeNull();
    expect(detectAudioFormat(Buffer.from("hello"))).toBeNull();
  });
});

describe("validateAudioFile", () => {
  it("accepts a real audio file and reports duration/bitrate", async () => {
    const f = path.join(tmp(), "a.wav");
    fs.writeFileSync(f, makeWav(6));
    const v = await validateAudioFile(f);
    expect(v.format).toBe("wav");
    expect(v.durationSec).toBe(6);
    expect(v.bitrateKbps).toBe(128);
  });
  it("rejects tiny, fake and too-short files", async () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, "tiny"), "x");
    await expect(validateAudioFile(path.join(d, "tiny"))).rejects.toBeInstanceOf(AudioValidationError);
    fs.writeFileSync(path.join(d, "fake.mp3"), Buffer.concat([Buffer.from("<html>"), Buffer.alloc(20000)]));
    await expect(validateAudioFile(path.join(d, "fake.mp3"))).rejects.toThrow(/not a supported audio/);
    fs.writeFileSync(path.join(d, "short.wav"), makeWav(1, 44100));
    await expect(validateAudioFile(path.join(d, "short.wav"))).rejects.toThrow(/too short/);
  });
  it("enforces max size", async () => {
    const f = path.join(tmp(), "a.wav");
    fs.writeFileSync(f, makeWav(6));
    await expect(validateAudioFile(f, { maxBytes: 1000 })).rejects.toThrow(/size/);
  });
});

describe("local storage (content-addressed, deduplicating)", () => {
  it("stores once per hash and blocks traversal", async () => {
    const root = tmp();
    const s = new LocalStorage(root);
    const src = path.join(tmp(), "a.wav");
    fs.writeFileSync(src, makeWav(6));
    const hash = await hashFile(src);
    const a = await s.put(src, hash, "wav");
    const b = await s.put(src, hash, "wav");
    expect(a.existed).toBe(false);
    expect(b.existed).toBe(true);
    expect(a.key).toBe(`${hash.slice(0, 2)}/${hash}.wav`);
    expect(await s.exists(a.key)).toBe(true);
    await s.remove(a.key);
    expect(await s.exists(a.key)).toBe(false);
    expect(() => s.absolutePath("../../etc/passwd")).toThrow();
    await expect(s.put(src, "../evil", "wav")).rejects.toThrow(/Invalid archive key/);
    await expect(s.put(src, hash, "../x")).rejects.toThrow(/Invalid archive key/);
  });
});

describe("downloadToFile", () => {
  const opts = { stallMs: 2000, totalMs: 10000 };
  it("downloads and reports real progress", async () => {
    const wav = makeWav(6);
    const srv = await serve((_q, res) => { res.writeHead(200, { "content-type": "audio/wav", "content-length": wav.length }); res.end(wav); });
    const dest = path.join(tmp(), "x.part");
    const seen: number[] = [];
    const n = await downloadToFile(`${srv.url}/a.wav`, dest, { ...opts, maxBytes: 10_000_000, onProgress: (r) => seen.push(r) });
    await srv.close();
    expect(n).toBe(wav.length);
    expect(fs.statSync(dest).size).toBe(wav.length);
    expect(seen.at(-1)).toBe(wav.length);
  });
  it("refuses files above the plan limit (Content-Length) and removes partial output", async () => {
    const srv = await serve((_q, res) => { res.writeHead(200, { "content-type": "audio/mpeg", "content-length": 5_000_000 }); res.end(Buffer.alloc(10)); });
    const dest = path.join(tmp(), "x.part");
    await expect(downloadToFile(srv.url, dest, { ...opts, maxBytes: 1000 })).rejects.toBeInstanceOf(PermanentError);
    await srv.close();
    expect(fs.existsSync(dest)).toBe(false);
  });
  it("refuses HTML responses and 4xx", async () => {
    const srv = await serve((q, res) => { if (q.url === "/404") { res.writeHead(404); return res.end(); } res.writeHead(200, { "content-type": "text/html" }); res.end("<html>"); });
    await expect(downloadToFile(`${srv.url}/`, path.join(tmp(), "a"), { ...opts, maxBytes: 1e6 })).rejects.toThrow(/did not return an audio/);
    await expect(downloadToFile(`${srv.url}/404`, path.join(tmp(), "b"), { ...opts, maxBytes: 1e6 })).rejects.toBeInstanceOf(PermanentError);
    await srv.close();
  });
  it("treats 5xx as transient (not permanent)", async () => {
    const srv = await serve((_q, res) => { res.writeHead(503); res.end(); });
    const err = await downloadToFile(srv.url, path.join(tmp(), "a"), { ...opts, maxBytes: 1e6 }).catch((e) => e);
    await srv.close();
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(PermanentError);
  });
  it("aborts a stalled transfer", async () => {
    const srv = await serve((_q, res) => { res.writeHead(200, { "content-type": "audio/mpeg" }); res.write(Buffer.alloc(10)); /* never ends */ });
    const err = await downloadToFile(srv.url, path.join(tmp(), "a"), { maxBytes: 1e6, stallMs: 300, totalMs: 10000 }).catch((e) => e);
    await srv.close();
    expect(String(err.message)).toMatch(/stalled|aborted/i);
  });
  it("supports cancellation via AbortSignal", async () => {
    const srv = await serve((_q, res) => { res.writeHead(200, { "content-type": "audio/mpeg" }); res.write(Buffer.alloc(10)); });
    const ac = new AbortController();
    const p = downloadToFile(srv.url, path.join(tmp(), "a"), { maxBytes: 1e6, stallMs: 5000, totalMs: 10000, signal: ac.signal });
    setTimeout(() => ac.abort(new CancelledError()), 150);
    await expect(p).rejects.toBeInstanceOf(CancelledError);
    await srv.close();
  });
  it("rejects non-http schemes", async () => {
    await expect(downloadToFile("file:///etc/passwd", path.join(tmp(), "a"), { ...opts, maxBytes: 1e6 })).rejects.toBeInstanceOf(PermanentError);
  });
});
