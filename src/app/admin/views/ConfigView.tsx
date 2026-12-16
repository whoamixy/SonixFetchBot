"use client";

import { useState } from "react";
import { adm, fmtDate, type Me } from "../lib/api";
import { notify, useLoad, Head, Card, Row, Grow, Btn, Pill, Seg, Empty, SkeletonCard, ErrList, Field, Switch, IconBtn } from "../lib/ui";

interface ProviderRow {
  key: string;
  name: string;
  enabled: boolean;
  priority: number;
  config: Record<string, unknown>;
  requests: number;
  failures: number;
  lastStatus: string;
  lastError: string | null;
  lastLatencyMs: number | null;
  lastCheckedAt: string | null;
  configured: boolean;
  description: string;
  capabilities: { search: boolean; metadata: boolean; artwork: boolean; preview: boolean; fullAudio: boolean; download: boolean };
  configHint: string | null;
}

interface SystemInfo {
  config: Record<string, unknown>;
}

export default function ConfigView({ me, can, reload }: { me: Me; can: (p: string) => boolean; reload: () => void }) {
  const write = can("write");
  const [tab, setTab] = useState<"providers" | "server">("providers");

  return (
    <div className="stack">
      <Head title="Remote config" sub="Providers and server configuration" />
      <Seg ariaLabel="Config sections" current={tab} options={[
        { id: "providers", label: "Providers" },
        { id: "server", label: "Server" },
      ]} onSelect={(id) => setTab(id)} />
      {tab === "providers" ? <ProvidersSection me={me} can={can} /> : <ServerSection reload={reload} />}
    </div>
  );
}

function ProvidersSection({ me, can }: { me: Me; can: (p: string) => boolean }) {
  const write = can("write");
  const { data, error, loading, reload } = useLoad<{ items: ProviderRow[] }>("providers", 0, []);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; latencyMs: number; results: number; error?: string } | undefined>>({});

  const items = data?.items ?? [];
  const testsSince = Object.values(testResults).length;

  async function toggle(p: ProviderRow) {
    if (!write) return;
    setBusyKey(p.key);
    try {
      await adm(`providers/${p.key}`, { method: "PATCH", body: { enabled: !p.enabled } });
      notify(`${p.name} ${p.enabled ? "disabled" : "enabled"}`);
      reload();
    } catch (e: any) { notify(e?.message ?? "Save failed", true); }
    finally { setBusyKey(null); }
  }

  async function setPriority(p: ProviderRow, priority: number) {
    if (!write) return;
    setBusyKey(p.key);
    try {
      await adm(`providers/${p.key}`, { method: "PATCH", body: { priority } });
      reload();
    } catch (e: any) { notify(e?.message ?? "Save failed", true); }
    finally { setBusyKey(null); }
  }

  async function setConfig(p: ProviderRow, cfg: { limit?: number; timeoutMs?: number }) {
    if (!write) return;
    setBusyKey(p.key);
    try {
      await adm(`providers/${p.key}`, { method: "PATCH", body: { config: cfg } });
      notify("Config saved");
      reload();
    } catch (e: any) { notify(e?.message ?? "Save failed", true); }
    finally { setBusyKey(null); }
  }

  async function runTest(p: ProviderRow) {
    setBusyKey(p.key);
    setTestResults((r) => ({ ...r, [p.key]: undefined as never }));
    try {
      const r = await adm<{ ok: boolean; latencyMs: number; results: number; error?: string }>(`providers/${p.key}/test`, { method: "POST" });
      setTestResults((prev) => ({ ...prev, [p.key]: r }));
      notify(r.ok ? `${p.name}: reachable (${r.latencyMs}ms, ${r.results} results)` : `${p.name}: ${r.error}`, !r.ok);
      reload();
    } catch (e: any) { notify(e?.message ?? "Test failed", true); }
    finally { setBusyKey(null); }
  }

  if (loading && !data) return <><SkeletonCard height={120} /><SkeletonCard height={120} /></>;
  if (error && !data) return (<Card><ErrList errors={[error]} /><div style={{ marginTop: 10 }}><Btn onClick={reload} tone="primary">Retry</Btn></div></Card>);
  if (items.length === 0) return <Empty>No providers configured.</Empty>;

  return (
    <div className="stack">
      <Card>
        <p className="muted">Providers are search sources for tracks. Toggle them and set a priority (lower = earlier in the fallback chain). Tests run a tiny search.</p>
      </Card>
      {items.map((p) => {
        const test = testResults[p.key];
        return (
          <Card key={p.key}>
            <Row>
              <Grow>
                <div className="wrap"><b>{p.name}</b><Pill tone={p.enabled ? "ok" : ""}>{p.enabled ? "Enabled" : "Disabled"}</Pill>{p.configured ? <Pill tone="ok">Configured</Pill> : <Pill tone="warn">Not configured</Pill>}</div>
                <div className="muted">{p.description}{p.configHint ? ` · ${p.configHint}` : ""}</div>
              </Grow>
              <div style={{ display: "flex", gap: 6 }}>
                {write ? <Btn disabled={!!busyKey} onClick={() => toggle(p)}>{p.enabled ? "Disable" : "Enable"}</Btn> : null}
                <IconBtn icon="activity" title="Test connection" disabled={!!busyKey} onClick={() => runTest(p)} />
              </div>
            </Row>
            <Row>
              <Grow><div className="muted">Priority</div></Grow>
              <input type="number" aria-label={`Priority for ${p.name}`} min={0} max={1000} value={p.priority} disabled={!write || !!busyKey} onChange={(e) => void setPriority(p, Number(e.target.value))} style={{ maxWidth: 90 }} />
            </Row>
            <Row>
              <Grow><div className="muted">Limit / timeout</div></Grow>
              <div className="wrap" style={{ gap: 6 }}>
                <input type="number" aria-label="Limit" defaultValue={(p.config.limit as number) ?? ""} placeholder="limit" min={1} max={30000} disabled={!write || !!busyKey} onBlur={(e) => setConfig(p, { limit: e.target.value ? Number(e.target.value) : undefined })} />
                <input type="number" aria-label="Timeout (ms)" defaultValue={(p.config.timeoutMs as number) ?? ""} placeholder="timeout ms" min={1} max={30000} disabled={!write || !!busyKey} onBlur={(e) => setConfig(p, { timeoutMs: e.target.value ? Number(e.target.value) : undefined })} />
              </div>
            </Row>
            <Row>
              <Grow><div className="muted">Requests {p.requests} · {p.failures} failures · last: {p.lastStatus}{p.lastLatencyMs ? ` (${p.lastLatencyMs}ms)` : ""}</div>{p.lastError ? <div className="errors">{p.lastError}</div> : null}{p.lastCheckedAt ? <div className="muted">checked {fmtDate(p.lastCheckedAt)}</div> : null}</Grow>
              <Pill tone={p.lastStatus === "ok" ? "ok" : p.lastStatus === "error" ? "warn" : ""}>{p.lastStatus}</Pill>
            </Row>
            {test && (
              <div className="wrap" style={{ marginTop: 4 }}>
                {test.ok ? <Pill tone="ok">Reachable</Pill> : <Pill tone="warn">{test.error ?? "Failed"}</Pill>}
                <span className="muted">{test.latencyMs}ms · {test.results} results</span>
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}

function ServerSection({ reload }: { reload: () => void }) {
  const { data, error, loading } = useLoad<SystemInfo>("system", 0, []);
  if (loading && !data) return <><SkeletonCard height={120} /><SkeletonCard height={120} /></>;
  if (error && !data) return <Card><ErrList errors={[error]} /></Card>;
  const c = data?.config as Record<string, unknown> | undefined;
  if (!c) return null;
  return (
    <Card title="Server configuration">
      {Object.entries(c).map(([k, v]) => (
        <Row key={k}>
          <Grow><div className="muted" style={{ wordBreak: "break-all" }}>{k}</div></Grow>
          <code>{v === null || v === undefined || v === "" ? "—" : String(v)}</code>
        </Row>
      ))}
    </Card>
  );
}
