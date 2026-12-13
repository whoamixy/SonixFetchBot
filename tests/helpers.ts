import http from "node:http";
import type { AddressInfo } from "node:net";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { setTransport, type TgResponse } from "@/bot/telegram";
import { clearSettingsCache } from "@/lib/settings";
import { resetRateLimits } from "@/lib/security";
import { _resetSeedForTests, ensureSeed } from "@/services/seed";
import { clearPlanCache } from "@/services/users";

export async function resetDb() {
  await db.execute(sql`truncate table users, plans, providers, tracks, downloads, favorites, payments, settings, broadcasts, logs, admin_users restart identity cascade`);
}

/** Minimal valid PCM WAV (mono, 8 kHz, 16-bit) – enough for real format/duration validation. */
export function makeWav(seconds = 6, sampleRate = 8000): Buffer {
  const dataLen = seconds * sampleRate * 2;
  const b = Buffer.alloc(44 + dataLen);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + dataLen, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sampleRate, 24);
  b.writeUInt32LE(sampleRate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(dataLen, 40);
  for (let i = 0; i < seconds * sampleRate; i++) b.writeInt16LE(Math.round(Math.sin(i / 20) * 8000), 44 + i * 2);
  return b;
}

export async function serve(handler: http.RequestListener) {
  const server = http.createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}

export interface Call {
  method: string;
  body: Record<string, any>;
  isForm: boolean;
}

/** Installs a fake Telegram transport that records every API call. */
export function fakeTelegram(extra: (method: string, body: any) => TgResponse | undefined = () => undefined) {
  const calls: Call[] = [];
  let id = 100;
  setTransport(async (method, body) => {
    const isForm = body instanceof FormData;
    const plain = isForm ? Object.fromEntries([...(body as FormData).entries()].map(([k, v]) => [k, typeof v === "string" ? v : "[file]"])) : (body as Record<string, any>);
    calls.push({ method, body: plain, isForm });
    const custom = extra(method, plain);
    if (custom) return custom;
    if (method === "sendAudio") return { ok: true, result: { message_id: ++id, audio: { file_id: "FILE_ID_1" } } };
    return { ok: true, result: { message_id: ++id } };
  });
  return { calls, find: (m: string) => calls.filter((c) => c.method === m), restore: () => setTransport(null) };
}

/** Truncates everything, clears in-process caches and re-seeds default plans/providers. */
export async function freshDb() {
  await resetDb();
  _resetSeedForTests();
  clearPlanCache();
  clearSettingsCache();
  resetRateLimits();
  await ensureSeed();
}

let uid = 1;
export const nextUpdateId = () => ++uid * 10 + Math.floor(Math.random() * 9);
