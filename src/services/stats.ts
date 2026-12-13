import { sql } from "drizzle-orm";
import { db } from "@/db";
import { listProviders } from "@/providers/registry";
import { storageUsage } from "./cleanup";

type Row = Record<string, unknown>;
const rows = async (q: ReturnType<typeof sql>) => (await db.execute(q)).rows as Row[];

export async function workerStatus() {
  const r = await rows(sql`select value, updated_at from settings where key like 'worker.%' order by updated_at desc limit 10`);
  return r.map((x) => {
    const v = x.value as { instance: string; active: number; processed: number; concurrency: number; startedAt: string };
    const at = new Date(x.updated_at as string);
    return { ...v, lastSeen: at, alive: Date.now() - at.getTime() < 45_000 };
  });
}

export async function overview() {
  const t0 = Date.now();
  const [u] = await rows(sql`select count(*)::int total,
      count(*) filter (where last_seen_at > now() - interval '24 hours')::int active24h,
      count(*) filter (where last_seen_at > now() - interval '7 days')::int active7d,
      count(*) filter (where created_at > now() - interval '7 days')::int new7d,
      count(*) filter (where premium_until > now() and plan <> 'free')::int premium,
      count(*) filter (where status = 'restricted')::int restricted
    from users`);
  const dbLatencyMs = Date.now() - t0;
  const [d] = await rows(sql`select count(*)::int total,
      count(*) filter (where status='done')::int done,
      count(*) filter (where status='failed')::int failed,
      count(*) filter (where status='cancelled')::int cancelled,
      count(*) filter (where status in ('queued','processing'))::int active,
      count(*) filter (where status='queued')::int queued
    from downloads`);
  const [p] = await rows(sql`select
      coalesce(sum(amount) filter (where status='paid' and kind='premium'),0)::int premium_stars,
      coalesce(sum(amount) filter (where status='paid' and kind='donation'),0)::int donation_stars,
      coalesce(sum(amount) filter (where status='refunded'),0)::int refunded_stars,
      count(*) filter (where status='paid')::int paid_count
    from payments`);
  const series = async (table: string, filter: string, extra = "count(*)") => {
    const q = `select to_char(d::date,'MM-DD') as label, coalesce(x.n,0)::int as value
      from generate_series(current_date - 13, current_date, interval '1 day') d
      left join (select created_at::date as day, ${extra} as n from ${table} ${filter} group by 1) x on x.day = d::date order by d`;
    return (await db.execute(sql.raw(q))).rows as { label: string; value: number }[];
  };
  const [dl, failed, newUsers, revenue] = await Promise.all([
    series("downloads", "where status='done'"),
    series("downloads", "where status='failed'"),
    series("users", ""),
    series("payments", "where status='paid'", "sum(amount)"),
  ]);
  const top = await rows(sql`select id, title, artist, provider, download_count from tracks where download_count > 0 order by download_count desc limit 5`);
  const byProvider = await rows(sql`select provider, count(*)::int n from tracks where file_hash is not null group by provider order by n desc`);
  return {
    users: u,
    downloads: d,
    payments: p,
    series: { downloads: dl, failed, newUsers, revenue },
    top,
    archiveByProvider: byProvider,
    providers: (await listProviders()).map((x) => ({ key: x.key, name: x.name, enabled: x.enabled, configured: x.configured, status: x.lastStatus, latencyMs: x.lastLatencyMs, failures: x.failures, requests: x.requests, lastError: x.lastError })),
    health: { db: { ok: true, latencyMs: dbLatencyMs }, workers: await workerStatus(), storage: await storageUsage() },
  };
}
