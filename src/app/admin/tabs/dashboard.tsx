"use client";

import { useLoad, Stat, Card, Loading, ErrorBox, cx } from "../lib";
import { BarChart, LineChart, ChartLabels } from "../charts";

export function DashboardTab() {
  const { data, error, loading, reload } = useLoad<any>("stats", 30000);
  if (loading) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return null;
  const series = data.series ?? {};
  const workers = data.health?.workers ?? [];
  const storage = data.health?.storage ?? {};
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
      <Stat label="Users" value={data.users?.total ?? 0} sub={`+${data.users?.new7d ?? 0} new / 7d`} />
      <Stat label="Active (24h)" value={data.users?.active24h ?? 0} sub={`7d: ${data.users?.active7d ?? 0}`} />
      <Stat label="Premium" value={data.users?.premium ?? 0} sub={`${data.users?.restricted ?? 0} restricted`} tone="ok" />
      <Stat label="Downloads done" value={data.downloads?.done ?? 0} sub={`${data.downloads?.failed ?? 0} failed · ${data.downloads?.active ?? 0} active`} />
      <Stat label="Queue" value={data.downloads?.queued ?? 0} sub={`active: ${data.downloads?.active ?? 0}`} tone={data.downloads?.queued ? "warn" : undefined} />
      <Stat label="Premium stars" value={data.payments?.premium_stars ?? 0} sub={`${data.payments?.paid_count ?? 0} paid`} tone="ok" />
      <Stat label="Donation stars" value={data.payments?.donation_stars ?? 0} />
      <Stat label="Workers" value={workers.map((w: any) => (w.alive ? "●" : "○")).join(" ") || "—"} sub={workers.length ? `${workers.filter((w: any) => w.alive).length}/${workers.length} alive` : "no worker heartbeats"} />

      <Card title="Downloads — last 14 days" className="col-span-2 lg:col-span-2">
        <BarChart data={series.downloads ?? []} color="#b8d65b" />
        <ChartLabels data={series.downloads ?? []} />
      </Card>
      <Card title="Failed downloads — last 14 days" className="col-span-2">
        <BarChart data={series.failed ?? []} color="#ff8a8a" />
        <ChartLabels data={series.failed ?? []} />
      </Card>
      <Card title="New users — last 14 days" className="col-span-2 lg:col-span-2">
        <LineChart data={series.newUsers ?? []} color="#e3b04f" />
        <ChartLabels data={series.newUsers ?? []} />
      </Card>
      <Card title="Stars revenue — last 14 days" className="col-span-2 lg:col-span-2">
        <LineChart data={series.revenue ?? []} color="#b8d65b" />
        <ChartLabels data={series.revenue ?? []} />
      </Card>

      <Card title="Top tracks by downloads" className="col-span-2">
        <ul className="divide-y divide-white/5 text-sm">
          {(data.top ?? []).map((t: any) => (
            <li key={t.id} className="flex items-center gap-3 py-2">
              <span className="text-mute">#{t.id}</span>
              <span className="min-w-0 flex-1 truncate">{t.title} — {t.artist}</span>
              <span className="font-mono text-xs text-mute">{t.download_count}</span>
            </li>
          ))}
          {!data.top?.length && <li className="py-4 text-center text-sm text-mute">No downloads yet</li>}
        </ul>
      </Card>

      <Card title="Archive by provider" className="col-span-2">
        <ul className="space-y-2">
          {(data.archiveByProvider ?? []).map((r: any) => (
            <li key={r.provider} className="flex items-center justify-between text-sm">
              <span>{r.provider}</span>
              <span className="font-mono text-xs text-mute">{r.n} tracks</span>
            </li>
          ))}
          {!data.archiveByProvider?.length && <li className="py-4 text-center text-sm text-mute">Archive is empty</li>}
        </ul>
      </Card>

      <Card title="Storage" className="col-span-2 lg:col-span-1">
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <div>
            <dt className="text-xs text-mute">Archive</dt>
            <dd className="font-mono">{Math.round((storage.archiveBytes ?? 0) / 1048576)} MB</dd>
          </div>
          <div>
            <dt className="text-xs text-mute">Files</dt>
            <dd className="font-mono">{storage.archiveCount ?? 0}</dd>
          </div>
          <div>
            <dt className="text-xs text-mute">Temp</dt>
            <dd className="font-mono">{Math.round((storage.tmpBytes ?? 0) / 1048576)} MB</dd>
          </div>
          <div>
            <dt className="text-xs text-mute">Temp files</dt>
            <dd className="font-mono">{storage.tmpCount ?? 0}</dd>
          </div>
        </dl>
      </Card>

      <Card title="Providers" className="col-span-2 lg:col-span-1">
        <ul className="divide-y divide-white/5">
          {(data.providers ?? []).map((p: any) => (
            <li key={p.key} className="flex items-center justify-between py-2 text-sm">
              <span className="flex items-center gap-2">
                <span className={cx("h-2 w-2 rounded-full", p.enabled ? "bg-lime" : "bg-bad")} />
                {p.name ?? p.key}
              </span>
              <span className="text-xs text-mute">{p.configured ? "configured" : "missing config"} · {p.failures ?? 0} failures</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
