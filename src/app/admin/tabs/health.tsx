"use client";

import { useState } from "react";
import { adm, useLoad, cx, Card, Loading, ErrorBox, Btn, Pill, notify } from "../lib";

export function HealthTab() {
  const { data: system, error: sysErr, loading: sysLoading, reload: sysReload } = useLoad<any>("system", 30000);
  const { data: logs, error: logErr, loading: logLoading, reload: logReload } = useLoad<any>("logs");
  const [webhookMsg, setWebhookMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const setWebhook = async (action: "register" | "delete") => {
    setBusy(true);
    setWebhookMsg("");
    try {
      await adm("system/webhook", { method: "POST", body: { action } });
      setWebhookMsg(action === "register" ? "Webhook registered ✓" : "Webhook deleted ✓");
      notify(action === "register" ? "Webhook registered" : "Webhook deleted");
      sysReload();
    } catch (e: any) {
      setWebhookMsg(e.message);
      notify(e.message, "error");
    } finally {
      setTimeout(() => setWebhookMsg(""), 5000);
      setBusy(false);
    }
  };

  const cleanup = async () => {
    setBusy(true);
    setWebhookMsg("");
    try {
      const r = await adm("system/cleanup", { method: "POST" });
      setWebhookMsg(`Cleanup done — ${r.tmpRemoved} tmp, ${r.archiveRemoved} archive`);
      notify(`Cleanup done — ${r.tmpRemoved} tmp, ${r.archiveRemoved} archive`);
      sysReload();
    } catch (e: any) {
      setWebhookMsg(e.message);
      notify(e.message, "error");
    } finally {
      setTimeout(() => setWebhookMsg(""), 5000);
      setBusy(false);
    }
  };

  if (sysLoading || logLoading) return <Loading />;

  return (
    <div className="flex flex-col gap-4">
      <Card title="Runtime" right={<span className="text-xs text-mute">auto-refresh 30s</span>}>
        {sysErr ? (
          <ErrorBox message={sysErr} onRetry={sysReload} />
        ) : system ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <p className="text-xs text-mute">App URL</p>
              <p className="mt-1 break-all font-mono text-sm">{system.webhookTarget ?? "—"}</p>
            </div>
            <div>
              <p className="text-xs text-mute">ffmpeg</p>
              <p className="mt-1 text-sm">{system.ffmpeg ? "available" : "NOT available"}</p>
            </div>
            <div>
              <p className="text-xs text-mute">Workers</p>
              <ul className="mt-1 space-y-1">
                {(system.workers ?? []).map((w: any, i: number) => (
                  <li key={i} className="text-sm">
                    <span className={cx("mr-2 inline-block h-2 w-2 rounded-full align-middle", w.alive ? "bg-lime" : "bg-bad")} />
                    {w.instance} · {w.active}/{w.concurrency} · {Math.round(w.processed ?? 0)} processed
                  </li>
                ))}
                {!system.workers?.length && <li className="text-sm text-mute">no heartbeats</li>}
              </ul>
            </div>
            <div>
              <p className="text-xs text-mute">Webhook</p>
              <p className="mt-1 break-all text-sm">{system.webhook?.url ?? (system.bot ? "not registered" : "no token")}</p>
              {system.webhook?.lastError && <p className="mt-1 text-xs text-bad">{system.webhook.lastError}</p>}
            </div>
          </div>
        ) : null}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Btn small tone="primary" disabled={busy} onClick={() => setWebhook("register")}>Register webhook</Btn>
          <Btn small tone="danger" disabled={busy} onClick={() => setWebhook("delete")}>Delete webhook</Btn>
          <Btn small onClick={cleanup} disabled={busy}>Cleanup now</Btn>
          {webhookMsg && <span className="text-sm text-mute">{webhookMsg}</span>}
        </div>
      </Card>

      <Card title="Recent logs" right={<p className="text-xs text-mute">{logs?.items?.length ?? 0} entries</p>}>
        {logErr ? (
          <ErrorBox message={logErr} onRetry={logReload} />
        ) : (
          <ul className="max-h-[420px] divide-y divide-white/5 overflow-y-auto rounded-xl border border-line bg-bg2">
            {(logs?.items ?? []).map((l: any) => (
              <li key={l.id} className="px-3 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-mute">{new Date(l.createdAt).toLocaleString()}</span>
                  <Pill tone={l.level === "error" ? "red" : l.level === "warn" ? "amber" : "slate"}>{l.level}</Pill>
                  <span className="font-mono text-mute">{l.category}</span>
                </div>
                <p className="mt-1 break-words text-ink">{l.message}</p>
              </li>
            ))}
            {!logs?.items?.length && <li className="py-6 text-center text-sm text-mute">No log entries</li>}
          </ul>
        )}
      </Card>
    </div>
  );
}
