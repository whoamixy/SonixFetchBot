import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import NodeID3 from "node-id3";
import { cfg } from "@/lib/config";

export class AudioValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AudioValidationError";
  }
}

export interface DetectedFormat {
  format: "mp3" | "aac" | "flac" | "ogg" | "wav" | "m4a";
  ext: string;
  mime: string;
}

/** Magic-byte detection – never trust the file extension or Content-Type from a remote server. */
export function detectAudioFormat(head: Buffer): DetectedFormat | null {
  if (head.length < 12) return null;
  const s = (a: number, b: number) => head.subarray(a, b).toString("latin1");
  if (s(0, 3) === "ID3") return { format: "mp3", ext: "mp3", mime: "audio/mpeg" };
  if (s(0, 4) === "fLaC") return { format: "flac", ext: "flac", mime: "audio/flac" };
  if (s(0, 4) === "OggS") return { format: "ogg", ext: "ogg", mime: "audio/ogg" };
  if (s(0, 4) === "RIFF" && s(8, 12) === "WAVE") return { format: "wav", ext: "wav", mime: "audio/wav" };
  if (s(4, 8) === "ftyp") return { format: "m4a", ext: "m4a", mime: "audio/mp4" };
  if (head[0] === 0xff && (head[1] & 0xf6) === 0xf0) return { format: "aac", ext: "aac", mime: "audio/aac" };
  if (head[0] === 0xff && (head[1] & 0xe0) === 0xe0 && ((head[1] >> 1) & 3) !== 0) return { format: "mp3", ext: "mp3", mime: "audio/mpeg" };
  return null;
}

export interface ValidatedAudio extends DetectedFormat {
  durationSec: number;
  bitrateKbps: number | null;
  size: number;
}

export async function validateAudioFile(
  file: string,
  opts: { minBytes?: number; minDurationSec?: number; maxDurationSec?: number; maxBytes?: number } = {},
): Promise<ValidatedAudio> {
  const st = await fs.promises.stat(file);
  if (st.size < (opts.minBytes ?? 10_000)) throw new AudioValidationError("Downloaded file is too small to be valid audio");
  if (opts.maxBytes && st.size > opts.maxBytes) throw new AudioValidationError("File exceeds the allowed size");
  const fh = await fs.promises.open(file, "r");
  const head = Buffer.alloc(16);
  try {
    await fh.read(head, 0, 16, 0);
  } finally {
    await fh.close();
  }
  const det = detectAudioFormat(head);
  if (!det) throw new AudioValidationError("File is not a supported audio format");

  const { parseFile } = await import("music-metadata");
  let meta;
  try {
    meta = await parseFile(file, { duration: true });
  } catch {
    throw new AudioValidationError("Audio file is corrupt or unreadable");
  }
  const dur = meta.format.duration ?? 0;
  if (!(dur > 0)) throw new AudioValidationError("Could not determine audio duration (file may be corrupt)");
  if (dur < (opts.minDurationSec ?? 5)) throw new AudioValidationError("Audio is too short");
  if (dur > (opts.maxDurationSec ?? 3 * 3600)) throw new AudioValidationError("Audio is too long");
  return { ...det, durationSec: Math.round(dur), bitrateKbps: meta.format.bitrate ? Math.round(meta.format.bitrate / 1000) : null, size: st.size };
}

/** Writes ID3 tags (+ cover) into MP3 files. Other containers are left untouched. */
export function tagAudio(file: string, format: string, tags: { title: string; artist: string; album?: string | null; comment?: string }, cover?: { buf: Buffer; mime: string }): boolean {
  if (format !== "mp3") return false;
  const t: NodeID3.Tags = {
    title: tags.title,
    artist: tags.artist,
    album: tags.album ?? undefined,
    comment: tags.comment ? { language: "eng", text: tags.comment } : undefined,
  };
  if (cover) t.image = { mime: cover.mime, type: { id: 3, name: "front cover" }, description: "Cover", imageBuffer: cover.buf };
  return NodeID3.write(t, file) === true;
}

export async function hashFile(file: string): Promise<string> {
  const h = crypto.createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    fs.createReadStream(file)
      .on("data", (d) => h.update(d))
      .on("end", () => resolve())
      .on("error", reject);
  });
  return h.digest("hex");
}

let ffmpegOk: boolean | null = null;
export function ffmpegAvailable(): boolean {
  if (ffmpegOk === null) {
    try {
      ffmpegOk = spawnSync(cfg().ffmpegPath, ["-version"], { timeout: 5000 }).status === 0;
    } catch {
      ffmpegOk = false;
    }
  }
  return ffmpegOk;
}

export function resetFfmpegProbe() {
  ffmpegOk = null;
}

/** Transcode DOWN to MP3 at a fixed bitrate (metadata and cover are preserved). */
export function transcodeToMp3(input: string, output: string, kbps: number, timeoutMs = 180_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(cfg().ffmpegPath, ["-y", "-i", input, "-vn", "-map_metadata", "0", "-codec:a", "libmp3lame", "-b:a", `${kbps}k`, "-id3v2_version", "3", output], { stdio: "ignore" });
    const timer = setTimeout(() => {
      p.kill("SIGKILL");
      reject(new Error("Transcoding timed out"));
    }, timeoutMs);
    p.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    p.on("close", (code) => {
      clearTimeout(timer);
      code === 0 ? resolve() : reject(new Error(`ffmpeg exited with code ${code}`));
    });
  });
}
