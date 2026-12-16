import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { httpFetch } from "@/lib/http";
import { resolveQuality, type QualityChoice } from "@/lib/quality";

let cachedFfmpeg: boolean | null = null;

export function ffmpegAvailable(): boolean {
  if (cachedFfmpeg !== null) return cachedFfmpeg;
  const envBin = process.env.FFMPEG_PATH?.trim();
  if (envBin && fs.existsSync(envBin)) {
    cachedFfmpeg = true;
    return true;
  }
  const commonPaths = ["/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/bin/ffmpeg"];
  for (const p of commonPaths) {
    if (fs.existsSync(p)) {
      cachedFfmpeg = true;
      return true;
    }
  }
  const pathEnv = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const dir of pathEnv) {
    const candidate = path.join(dir, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
    if (fs.existsSync(candidate)) {
      cachedFfmpeg = true;
      return true;
    }
  }
  cachedFfmpeg = false;
  return false;
}

function ffmpegBinary(): string {
  const envBin = process.env.FFMPEG_PATH?.trim();
  if (envBin && fs.existsSync(envBin)) return envBin;
  return "ffmpeg";
}

function guessExtension(urlStr: string, contentType: string | null): string {
  const ct = (contentType ?? "").toLowerCase();
  if (ct.includes("mpeg") || ct.includes("mp3")) return ".mp3";
  if (ct.includes("flac")) return ".flac";
  if (ct.includes("ogg") || ct.includes("opus")) return ".ogg";
  if (ct.includes("mp4") || ct.includes("m4a") || ct.includes("aac")) return ".m4a";
  if (ct.includes("wav")) return ".wav";

  try {
    const ext = path.extname(new URL(urlStr).pathname).toLowerCase();
    if ([".mp3", ".flac", ".ogg", ".opus", ".m4a", ".aac", ".wav", ".webm"].includes(ext)) {
      return ext;
    }
  } catch {
    // ignore
  }
  return ".mp3";
}

function transcodeToMp3(inputPath: string, outputPath: string, bitrateKbps: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const args = [
      "-y",
      "-i",
      inputPath,
      "-vn",
      "-c:a",
      "libmp3lame",
      "-b:a",
      `${bitrateKbps}k`,
      "-f",
      "mp3",
      outputPath,
    ];
    const proc = spawn(ffmpegBinary(), args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    proc.stderr?.on("data", (chunk) => {
      stderr += String(chunk);
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    proc.on("error", (err) => reject(err));
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.trim() || "transcode failed"}`));
    });
  });
}

export interface PreparedAudio {
  filePath: string;
  mimeType: string;
  fileName: string;
  qualityLabel: string;
  cleanup: () => Promise<void>;
}

function safeFileName(title: string, artist: string, ext: string): string {
  const base = `${artist} - ${title}`
    .replace(/[\\/:*?"<>|]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120) || "track";
  return `${base}${ext}`;
}

export async function prepareAudioFile(opts: {
  sourceUrl: string;
  title: string;
  artist: string;
  requestedQuality: QualityChoice;
  planMaxBitrate: number;
  sourceBitrateKbps?: number | null;
  maxBytes?: number;
  signal?: AbortSignal;
}): Promise<PreparedAudio> {
  const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "sonixfetch-"));
  const id = crypto.randomBytes(6).toString("hex");
  const cleanup = async () => {
    await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  };

  try {
    const res = await httpFetch(opts.sourceUrl, {
      signal: opts.signal,
      timeoutMs: 30_000,
      headers: { Accept: "audio/*,*/*;q=0.8" },
    });
    if (!res.ok) {
      throw new Error(`Audio download failed with status ${res.status}`);
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) {
      throw new Error("Downloaded audio stream is empty");
    }
    if (opts.maxBytes && opts.maxBytes > 0 && buf.length > opts.maxBytes) {
      throw new Error("Audio file exceeds maximum allowed size for your plan");
    }

    const ext = guessExtension(opts.sourceUrl, res.headers.get("content-type"));
    const rawPath = path.join(workDir, `raw_${id}${ext}`);
    await fs.promises.writeFile(rawPath, buf);

    const hasFfmpeg = ffmpegAvailable();
    const resolved = resolveQuality(opts.requestedQuality, {
      planMaxBitrate: opts.planMaxBitrate,
      sourceBitrateKbps: opts.sourceBitrateKbps,
      ffmpeg: hasFfmpeg,
    });

    if (resolved.targetBitrate && hasFfmpeg) {
      const mp3Path = path.join(workDir, `out_${id}_${resolved.targetBitrate}k.mp3`);
      await transcodeToMp3(rawPath, mp3Path, resolved.targetBitrate);
      if (opts.maxBytes && opts.maxBytes > 0) {
        const stat = await fs.promises.stat(mp3Path);
        if (stat.size > opts.maxBytes) {
          throw new Error("Converted audio file exceeds maximum allowed size for your plan");
        }
      }
      return {
        filePath: mp3Path,
        mimeType: "audio/mpeg",
        fileName: safeFileName(opts.title, opts.artist, ".mp3"),
        qualityLabel: resolved.label,
        cleanup,
      };
    }

    const mimeMap: Record<string, string> = {
      ".mp3": "audio/mpeg",
      ".flac": "audio/flac",
      ".ogg": "audio/ogg",
      ".opus": "audio/opus",
      ".m4a": "audio/mp4",
      ".aac": "audio/aac",
      ".wav": "audio/wav",
      ".webm": "audio/webm",
    };

    return {
      filePath: rawPath,
      mimeType: mimeMap[ext] ?? "audio/mpeg",
      fileName: safeFileName(opts.title, opts.artist, ext),
      qualityLabel: resolved.label,
      cleanup,
    };
  } catch (err) {
    await cleanup();
    throw err;
  }
}
