"use client";

import { useState } from "react";
import { adm, useLoad, cx, Card, Loading, ErrorBox, Btn, Pill, inputCls, Field, notify } from "../lib";

export function SearchTab() {
  const { data: providers, error, loading, reload } = useLoad<any>("providers");
  if (loading) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  const items = providers?.items ?? [];
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-mute">Search &amp; download engine — control provider enable, priority and limits, and test their health.</p>
      {items.map((p: any) => (
        <ProviderCard key={p.key} provider={p} onSaved={reload} />
      ))}
    </div>
  );
}

function ProviderCard({ provider, onSaved }: { provider: any; onSaved: () => void }) {
  const [config, setConfig] = useState({ enabled: provider.enabled, priority: provider.priority });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [testResult, setTestResult] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setMsg("");
    try {
      await adm(`providers/${provider.key}`, { method: "PATCH", body: { enabled: config.enabled, priority: Number(config.priority) } });
      setMsg("Saved ✓");
      notify("Provider saved");
      onSaved();
    } catch (e: any) {
      setMsg(e.message);
      notify(e.message, "error");
    } finally {
      setTimeout(() => setMsg(""), 4000);
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setTestResult(null);
    try {
      const r = await adm(`providers/${provider.key}/test`, { method: "POST" });
      setTestResult(r.ok ? `OK — ${r.latencyMs ?? "?"} ms` : `Failed — ${r.error ?? "unknown"}`);
      notify(r.ok ? "Provider test OK" : `Provider test failed — ${r.error ?? "unknown"}`, r.ok ? "ok" : "error");
    } catch (e: any) {
      setTestResult(`Failed — ${e.message}`);
      notify(`Provider test failed — ${e.message}`, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title={provider.name ?? provider.key}
      right={<Pill tone={provider.enabled ? "lime" : "red"}>{provider.enabled ? "enabled" : "disabled"}</Pill>}
    >
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Enabled">
          <button type="button" role="switch" aria-checked={config.enabled} onClick={() => setConfig({ ...config, enabled: !config.enabled })} className="tgl" data-on={config.enabled}>
            <span className="tgl-thumb" />
          </button>
        </Field>
        <Field label="Priority">
          <input className={inputCls} type="number" min={0} max={1000} value={config.priority} onChange={(e) => setConfig({ ...config, priority: e.target.value })} />
        </Field>
        <Field label="Configured">
          <p className="flex h-10 items-center gap-2 text-sm">
            <span className={cx("h-2 w-2 rounded-full", provider.configured ? "bg-lime" : "bg-amber")} />
            {provider.configured ? "yes" : "missing keys"}
          </p>
        </Field>
        <Field label="Health">
          <p className="flex h-10 items-center text-sm text-mute">{provider.requests ?? 0} requests · {provider.failures ?? 0} failures</p>
        </Field>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Btn small tone="primary" disabled={busy} onClick={save}>{busy ? "…" : "Save"}</Btn>
        <Btn small onClick={test} disabled={busy}>Test connection</Btn>
        {msg && <span className={cx("text-sm", msg.includes("✓") ? "text-lime" : "text-bad")}>{msg}</span>}
        {testResult && <span className="text-sm text-mute">{testResult}</span>}
      </div>
    </Card>
  );
}
