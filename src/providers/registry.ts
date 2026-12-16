/**
 * Provider registry.
 *
 * The code-level adapters live here; the "archive" row is a local pseudo-provider.
 * Admin controls (enable/disable, priority, config overrides) live in the providers
 * table — adding a provider means implementing MusicProvider and registering it above.
 *
 * Ordering rule: enabledAdapters() returns adapters in admin `priority` order (lower
 * number = first), and is what the multi-source fallback chain walks.
 */
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { providers } from "@/db/schema";
import { audius } from "./audius";
import { internetarchive } from "./internetarchive";
import { jamendo } from "./jamendo";
import type { MusicProvider } from "./types";

/** All code-level adapters. Add a new provider by implementing MusicProvider and registering it here. */
export const ADAPTERS: Record<string, MusicProvider> = {
  jamendo,
  audius,
  internetarchive,
};

/** The local central archive is exposed as a pseudo-provider so admins can toggle it like the others. */
export const ARCHIVE_KEY = "archive";

export function getAdapter(key: string): MusicProvider | undefined {
  return ADAPTERS[key];
}

export async function ensureProviderRows(): Promise<void> {
  const defs = [
    { key: ARCHIVE_KEY, name: "Central Archive", priority: 0 },
    { key: "jamendo", name: jamendo.name, priority: 10 },
    { key: "internetarchive", name: internetarchive.name, priority: 20 },
    { key: "audius", name: audius.name, priority: 30 },
  ];
  await db.insert(providers).values(defs).onConflictDoNothing();
}

export async function listProviders() {
  const rows = await db.select().from(providers).orderBy(providers.priority);
  return rows.map((r) => {
    const a = ADAPTERS[r.key];
    return {
      ...r,
      description: a?.description ?? "Search previously archived, authorised tracks stored on this server.",
      capabilities: a?.capabilities ?? { search: true, metadata: true, artwork: true, preview: true, fullAudio: true, download: true },
      configured: a ? a.isConfigured() : true,
      configHint: a?.configHint ?? null,
    };
  });
}

/** Enabled + configured adapters, ordered by admin priority. */
export async function enabledAdapters(): Promise<{ adapter: MusicProvider; config: Record<string, unknown> }[]> {
  const rows = await db.select().from(providers).where(eq(providers.enabled, true)).orderBy(providers.priority);
  const out: { adapter: MusicProvider; config: Record<string, unknown> }[] = [];
  for (const r of rows) {
    const adapter = ADAPTERS[r.key];
    if (adapter && adapter.isConfigured()) out.push({ adapter, config: r.config });
  }
  return out;
}

export async function archiveEnabled(): Promise<boolean> {
  const r = await db.select({ e: providers.enabled }).from(providers).where(eq(providers.key, ARCHIVE_KEY)).limit(1);
  return r[0]?.e ?? true;
}

export async function recordProviderResult(key: string, ok: boolean, latencyMs: number, error?: string): Promise<void> {
  await db
    .update(providers)
    .set({
      requests: sql`${providers.requests} + 1`,
      failures: ok ? providers.failures : sql`${providers.failures} + 1`,
      lastStatus: ok ? "ok" : "error",
      lastError: ok ? null : (error ?? "unknown error").slice(0, 300),
      lastLatencyMs: latencyMs,
      lastCheckedAt: new Date(),
    })
    .where(eq(providers.key, key))
    .catch(() => undefined);
}

/** Admin "Test connection": runs a tiny search and records the outcome. */
export async function testProvider(key: string): Promise<{ ok: boolean; latencyMs: number; results: number; error?: string }> {
  const a = ADAPTERS[key];
  if (!a) return { ok: true, latencyMs: 0, results: 0 };
  if (!a.isConfigured()) return { ok: false, latencyMs: 0, results: 0, error: a.configHint ?? "Not configured" };
  const t0 = Date.now();
  try {
    const res = await a.search("music", { limit: 3, timeoutMs: 8000 });
    const latencyMs = Date.now() - t0;
    await recordProviderResult(key, true, latencyMs);
    return { ok: true, latencyMs, results: res.length };
  } catch (e) {
    const latencyMs = Date.now() - t0;
    const error = e instanceof Error ? e.message : String(e);
    await recordProviderResult(key, false, latencyMs, error);
    return { ok: false, latencyMs, results: 0, error };
  }
}
