"use client";

import { useState } from "react";
import { adm, fmtDate, type Me } from "../lib/api";
import { notify, Head, Card, Row, Grow, Btn, Pill, Empty, SkeletonCard, ErrList, useLoad, Modal } from "../lib/ui";

interface Worker { instance: string; active: number; processed: number; concurrency: number; startedAt: string; lastSeen: string; alive: boolean }
interface Webhook { url: string; pending: number; lastError: string | null; lastErrorDate: number | null }
interface JobRow {
  job: { id: number; status: string; stage: string; progress: number; attempts: number; error: string | null; quality: string; createdAt: string };
  title: string; artist: string; provider: string; username: string | null; firstName: string | null;
}
interface SystemInfo {
  ffmpeg: boolean;
  workers: Worker[];
  webhook: Webhook | null;
  bot: { username: string; name: string } | { error: string } | null;
  webhookTarget: string | null;
  config: { workerEnabled: boolean; workerConcurrency: number; storageDir: string; telegramUploadLimitMb: number; archiveRetentionDays: number; archiveMaxGb: number; tmpMaxAgeMin?: number };
}

export default function WorkersView({ me, can, reload }: { me: Me; can: (p: string) => boolean; reload: () => void }) {
  const write = can("write");
  const superadmin = me.role === "superadmin";
  const { data, error, loading, reload: reloadSystem } = useLoad<SystemInfo>("system", 0, []);
  const { data: jobs, error: jobsError, reload: reloadJobs } = useLoad<{ items: JobRow[] }>("downloads?status=failed", 0, []);
  const { data: stuckData } = useLoad<{ items: JobRow[] }>("downloads?status=processing", 0, []);
  const [busy, setBusy] = useState(false);
  const [stuckOpen, setStuckOpen] = useState(false);

  const failed = jobs?.items ?? [];
  // Count from the server clock in the item payloads — never call Date.now() during render.
  const [now] = useState(() => Date.now());
  const stuckCount = (stuckData?.items ?? []).filter((j) => {
    const hb = (j.job as { heartbeatAt?: string | null }).heartbeatAt;
    return !hb || (now - new Date(hb).getTime()) > 15 * 60_000;
  }).length;

  async function retry(id: number) {
    try { await adm(`downloads/${id}/retry`, { method: "POST", body: {} }); notify("Job re-queued"); reloadJobs(); }
    catch (e: any) { notify(e?.message ?? "Could not retry", true); }
  }

  async function clearStuck() {
    setBusy(true);
    try {
      const r = await adm<{ cleared: number }>("downloads/clear-stuck", { method: "POST", body: { confirm: "CLEAR" } });
      notify(`Cleared ${r.cleared} stuck job${r.cleared === 1 ? "" : "s"}`);
      setStuckOpen(false); reloadJobs(); reloadSystem();
    } catch (e: any) { notify(e?.message ?? "Could not clear stuck jobs", true); }
    finally { setBusy(false); }
  }

  async function cleanup() {
    if (!write) return;
    setBusy(true);
    try {
      const r = await adm<{ tmpRemoved: number; archiveRemoved: number }>("system/cleanup", { method: "POST" });
      notify(`Cleanup done — ${r.tmpRemoved} tmp files, ${r.archiveRemoved} archived files removed`);
      reloadSystem();
    } catch (e: any) { notify(e?.message ?? "Cleanup failed", true); }
    finally { setBusy(false); }
  }

  async function webhook(action: "configure" | "delete") {
    setBusy(true);
    try {
      const r = await adm<{ ok: boolean; url?: string }>("system/webhook", { method: "POST", body: { action } });
      notify(action === "delete" ? "Webhook deleted" : "Webhook configured");
      reloadSystem();
    } catch (e: any) { notify(e?.message ?? "Webhook failed", true); }
    finally { setBusy(false); }
  }

  if (loading && !data) return (<div className="stack"><Head title="Workers" sub="Queue and webhook" /><Card><SkeletonCard height={140} /></Card></div>);
  const workers = data?.workers ?? [];
  const ffmpeg = data?.ffmpeg ?? false;
  const webhookInfo = data?.webhook ?? null;

  return (
    <div className="stack">
      <Head title="Workers" sub="Background queue and Telegram webhook" />

      <Card title="Workers" right={<Pill tone={workers.some((w) => w.alive) ? "ok" : ""}>{workers.length} reported</Pill>}>
        {workers.length === 0 ? (
          <Empty>No workers are reporting. Jobs processed in this process are recorded as workers report in.</Empty>
        ) : (
          workers.map((w, i) => (
            <Row key={i}>
              <Grow>
                <div><b>{w.instance || "Worker"}</b></div>
                <div className="muted">{w.processed} processed · {w.active} active · seen {fmtDate(w.lastSeen)}</div>
              </Grow>
              <Pill tone={w.alive ? "ok" : "warn"}>{w.alive ? <><span className="dot" />Alive</> : "Down"}</Pill>
            </Row>
          ))
        )}
      </Card>

      <Card title="Server">
        <Row><Grow><div>ffmpeg</div><div className="muted">Audio conversion requires ffmpeg</div></Grow><Pill tone={ffmpeg ? "ok" : "warn"}>{ffmpeg ? "Available" : "Not available"}</Pill></Row>
        <Row><Grow><div>Worker concurrency</div><div className="muted">{data?.config.workerEnabled ? "Enabled" : "Disabled"}</div></Grow><span>{data?.config.workerConcurrency ?? "—"}</span></Row>
        <Row><Grow><div>Upload limit</div><div className="muted">Telegram upload cap (MB)</div></Grow><span>{data?.config.telegramUploadLimitMb ?? "—"}</span></Row>
        <Row><Grow><div>Storage</div><div className="muted">Archive directory</div></Grow><code>{data?.config.storageDir ?? "—"}</code></Row>
        {error ? <ErrList errors={[error]} /> : null}
      </Card>

      <Card title="Webhook" right={superadmin ? <div className="wrap"><Btn onClick={() => webhook("configure")} disabled={busy}>Configure</Btn><Btn onClick={() => webhook("delete")} disabled={busy}>Delete</Btn></div> : <Pill>Superadmin only</Pill>}>
        {webhookInfo && !("error" in webhookInfo) ? (
          <div className="muted">
            <div>URL: <code style={{ wordBreak: "break-all" }}>{webhookInfo.url || "(none)"}</code></div>
            <div>{webhookInfo.pending} pending updates{webhookInfo.lastError ? ` · last error: ${webhookInfo.lastError}` : ""}</div>
          </div>
        ) : webhookInfo && "error" in webhookInfo ? (
          <ErrList errors={[`Webhook: ${webhookInfo.error}`]} />
        ) : (
          <Empty>Webhook not configured.</Empty>
        )}
        <div style={{ marginTop: 8 }}>
          {data?.webhookTarget ? <div className="muted">Target: <code>{data.webhookTarget}</code></div> : null}
          {data?.bot ? <div className="muted">Bot: <code>@{("username" in data.bot ? data.bot.username : "") || "—"}</code>{("error" in data.bot) ? <span> · error: {data.bot.error}</span> : null}</div> : null}
        </div>
      </Card>

      <Card title="Jobs" right={write ? <Btn onClick={() => setStuckOpen(true)} disabled={busy}>Clear stuck ({stuckCount})</Btn> : <Pill>Write only</Pill>}>
        <p className="muted" style={{ marginBottom: 8 }}>Failed jobs exit the retry queue automatically at 0 attempts left; retry re-queues through the same gates. Jobs processing for 15+ minutes with a dead heartbeat are considered stuck.</p>
        {jobsError && !jobs ? <ErrList errors={[jobsError]} /> : failed.length === 0 ? (
          <Empty>No failed jobs.</Empty>
        ) : (
          failed.slice(0, 12).map((j) => (
            <Row key={j.job.id}>
              <Grow>
                <div><b>{j.title}</b></div>
                <div className="muted">#{j.job.id} · {j.job.attempts} attempt{j.job.attempts === 1 ? "" : "s"} · {j.job.error ?? "unknown error"}</div>
              </Grow>
              {write ? <Btn onClick={() => retry(j.job.id)}>Retry</Btn> : <Pill>Read only</Pill>}
            </Row>
          ))
        )}
      </Card>

      <Card title="Cleanup" right={write ? <Btn onClick={cleanup} disabled={busy}>Run cleanup</Btn> : <Pill>Write only</Pill>}>
        <p className="muted">Removes temp files older than 60 minutes and archived tracks past their retention policy. Safe to run at any time.</p>
      </Card>
      <Modal open={stuckOpen} onClose={() => setStuckOpen(false)} title="Clear stuck jobs" note="Jobs that are processing with no heartbeat for 15+ minutes will be marked failed with reason 'Cleared as stuck'. Jobs still in flight are untouched." confirmLabel={busy ? "…" : "Clear stuck jobs"} danger expect="CLEAR" fields={[]} onConfirm={async () => { await clearStuck(); }} />
    </div>
  );
}
