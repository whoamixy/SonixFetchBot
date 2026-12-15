import { db } from "@/db";
import { logs } from "@/db/schema";

export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogCategory = "app" | "error" | "admin" | "download" | "provider" | "security" | "worker" | "payment" | "bot";

const SENSITIVE = /token|secret|password|authorization|hash|cookie/i;

/** Remove anything that looks like a credential before it is logged or shown in the dashboard. */
export function redact(meta: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!meta) return meta;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (SENSITIVE.test(k)) out[k] = "[redacted]";
    else if (v instanceof Error) out[k] = v.message;
    else out[k] = typeof v === "string" && v.length > 500 ? v.slice(0, 500) + "…" : v;
  }
  return out;
}

/** Structured JSON log to stdout + persisted to the logs table (best effort, never throws). */
export function log(level: LogLevel, category: LogCategory, message: string, meta?: Record<string, unknown>): void {
  const safe = redact(meta);
  const line = JSON.stringify({ t: new Date().toISOString(), level, category, message, ...(safe ? { meta: safe } : {}) });
  if (process.env.LOG_STDOUT !== "false") (level === "error" ? console.error : console.log)(line);
  if (level === "debug") return;
  // Best-effort persistence. log() runs in boot/error paths that must NEVER throw
  // synchronously (instrumentation hook, webhook catch, worker heartbeats): an absent or
  // misconfigured DATABASE_URL must not crash the server. stdout already got the line.
  try {
    const q = db.insert(logs).values({ level, category, message: message.slice(0, 1000), meta: safe ?? null });
    void Promise.resolve(q).catch(() => undefined);
  } catch {
    /* swallow: stdout already emitted the line */
  }
}
