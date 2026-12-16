"use client";

import { fmtDate, fmtBytes } from "../lib/api";
import { Icon, useLoad, Head, Card, Pill, Bars, Alert, Btn, Row, Grow, SkeletonCard } from "../lib/ui";
import type { Me } from "../lib/api";

interface Overview {
  users: { total: number; active24h: number; active7d: number; new7d: number; premium: number; restricted: number };
  downloads: { total: number; done: number; failed: number; cancelled: number; active: number; queued: number };
  payments: { premium_stars: number; donation_stars: number; refunded_stars: number; paid_count: number };
  series: { downloads: { label: string; value: number }[]; failed: { label: string; value: number }[]; newUsers: { label: string; value: number }[]; revenue: { label: string; value: number }[] };
  top: { id: number; title: string; artist: string; provider: string; download_count: number }[];
  archiveByProvider: { provider: string; n: number }[];
  providers: { key: string; name: string; enabled: boolean; configured: boolean; status: string; lastLatencyMs: number | null; failures: number; requests: number; lastError: string | null }[];
  health: { db: { ok: boolean; latencyMs: number }; workers: { instance: string; alive: boolean; active: number; processed: number; startedAt: string; lastSeen: string }[]; storage: { usedBytes: number; ttlHours?: number } };
}

export default function HomeView({ me }: { me: Me; can: (p: string) => boolean; reload: () => void }) {
  const { data, error, loading, reload } = useLoad<Overview>("stats", 5000);

  if (error && !data) {
    return (
      <>
        <Head title="Control room" sub="Melodia · live" />
        <Card>
          <div className="errors" role="alert">{error}</div>
          <div><Btn onClick={() => reload()} tone="primary">Retry</Btn></div>
        </Card>
      </>
    );
  }

  const u = data?.users ?? { total: 0, active24h: 0, active7d: 0, new7d: 0, premium: 0, restricted: 0 };
  const d = data?.downloads ?? { total: 0, done: 0, failed: 0, cancelled: 0, active: 0, queued: 0 };
  const p = data?.payments ?? { premium_stars: 0, donation_stars: 0, refunded_stars: 0, paid_count: 0 };
  const series = data?.series?.downloads ?? [];
  const workers = data?.health?.workers ?? [];
  const storageUsed = data?.health?.storage?.usedBytes ?? 0;
  const bars = series.slice(-4).map((x) => x.value);
  const failedSeries = data?.series?.failed ?? [];

  if (loading && !data) {
    return (
      <div className="stack">
        <Head title="Control room" sub="Melodia · live" />
        <Card className="hero"><div style={{ flex: 1 }}><SkeletonCard height={54} /></div></Card>
        <div className="kpis"><SkeletonCard height={96} /><SkeletonCard height={96} /><SkeletonCard height={96} /><SkeletonCard height={96} /></div>
        <Card><SkeletonCard height={110} /></Card>
        <Card><SkeletonCard height={96} /></Card>
      </div>
    );
  }

  return (
    <div className="stack">
      <Head title="Control room" sub="Melodia · live" action={<a className="btn icon" href="#/logs" aria-label="Alerts"><Icon name="bell" /></a>} />

      <Card className="hero">
        <div>
          <span className="label">Active in 24h</span>
          <b>{u.active24h}</b>
          <span className="muted">{u.active7d} active in 7 days · {u.new7d} new users last 7 days</span>
        </div>
        {bars.length ? <Bars values={bars} /> : null}
      </Card>

      <div className="kpis">
        <Kpi label="Users" value={u.total} sub={`${u.premium} premium · ${u.restricted} restricted`} />
        <Kpi label="Downloads" value={d.done} sub={`${d.failed} failed · ${d.cancelled} cancelled`} />
        <Kpi label="Queue" value={d.active} sub={`${d.queued} queued · processing`} />
        <Kpi label="Revenue" value={p.premium_stars} sub={`${p.paid_count} paid payments`} />
      </div>

      {d.failed > 0 && (
        <Alert action={<Btn tone="primary" onClick={() => { window.location.hash = "#/workers"; }}>View failed</Btn>}>
          <b>{d.failed} downloads failed</b> — review the queue.
        </Alert>
      )}

      <Card title="Bot & workers">
        {!loading && workers.length === 0 && <div className="muted">No workers are reporting yet. Jobs processed in this process are recorded here as they report in.</div>}
        {workers.map((w, i) => (
          <Row key={i}>
            <Grow>
              <div>{w.instance || `Worker ${i + 1}`}</div>
              <div className="muted">{w.lastSeen ? `seen ${fmtDate(w.lastSeen)}` : "no recent heartbeat"} · {w.processed} processed · {w.active} active</div>
            </Grow>
            <Pill tone={w.alive ? "ok" : "warn"}>{w.alive ? <><span className="dot" />Alive</> : "Down"}</Pill>
          </Row>
        ))}
      </Card>

      <Card title="Storage & revenue">
        <Row>
          <Grow><div>Storage used</div><div className="muted">archived track files</div></Grow>
          <span className="pill">{fmtBytes(storageUsed)}</span>
        </Row>
        <Row>
          <Grow><div>Donations</div><div className="muted">donation Stars (all time)</div></Grow>
          <span className="pill">{p.donation_stars} Stars</span>
        </Row>
        <Row>
          <Grow><div>Refunded</div><div className="muted">Stars returned to users</div></Grow>
          <span className="pill">{p.refunded_stars} Stars</span>
        </Row>
      </Card>

      {bars.length > 0 && (
        <Card title="Downloads — last 14 days">
          <Bars values={series.map((x) => x.value)} className="home-bars" />
          <div className="charts-labels">
            <span>{series[0]?.label}</span>
            <span>{series[Math.floor(series.length / 2)]?.label}</span>
            <span>{series[series.length - 1]?.label}</span>
          </div>
        </Card>
      )}
      {failedSeries.some((x) => x.value > 0) && (
        <Card title="Failed downloads — last 14 days">
          <Bars values={failedSeries.map((x) => x.value)} warn />
          <div className="charts-labels">
            <span>{failedSeries[0]?.label}</span>
            <span>{failedSeries[Math.floor(failedSeries.length / 2)]?.label}</span>
            <span>{failedSeries[failedSeries.length - 1]?.label}</span>
          </div>
        </Card>
      )}
    </div>
  );
}

function Kpi({ label, value, sub }: { label: string; value: number | string; sub?: string }) {
  return (
    <div className="card kpi">
      <span className="label">{label}</span>
      <b>{value}</b>
      {sub && <span className="muted">{sub}</span>}
    </div>
  );
}
