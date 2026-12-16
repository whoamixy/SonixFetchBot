"use client";

import { useState } from "react";
import { adm, fmtDate, type Me } from "../lib/api";
import { notify, Head, Card, Row, Grow, Btn, Pill, Empty, SkeletonCard, ErrList, Seg, Modal, useLoad } from "../lib/ui";
import { parse, renderBubble, showErrors } from "../lib/format";

interface BroadcastRow {
  id: number;
  text: string;
  audience: string;
  status: "draft" | "sending" | "done" | "cancelled";
  effectiveStatus: string;
  scheduledFor: string | null;
  total: number;
  sent: number;
  failed: number;
  blocked: number;
  cursor: number;
  createdBy: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

const AUDIENCES = ["all", "premium", "free", "active"] as const;
const STATUS_TONE = (s: string): "ok" | "warn" | "" => (s === "done" ? "ok" : s === "sending" || s === "scheduled" ? "warn" : "");

export default function BroadcastView({ me, can, reload }: { me: Me; can: (p: string) => boolean; reload: () => void }) {
  const write = can("broadcast");
  const { data, error, loading, reload: reloadBroadcasts } = useLoad<{ items: BroadcastRow[] }>("broadcasts", 0, []);
  const [createOpen, setCreateOpen] = useState(false);
  const [previewFor, setPreviewFor] = useState<BroadcastRow | null>(null);
  const [text, setText] = useState("");
  const [audience, setAudience] = useState<typeof AUDIENCES[number]>("all");
  const [scheduleAt, setScheduleAt] = useState("");
  const [busy, setBusy] = useState(false);

  const items = data?.items ?? [];

  async function create(textOverride?: string) {
    if (!write) return;
    const cleanText = (textOverride ?? text).trim();
    if (!cleanText) { notify("The message cannot be empty", true); return; }
    const errs = parse(cleanText).errors;
    if (errs.length) { notify(showErrors(errs), true); return; }
    setBusy(true);
    try {
      const body: Record<string, unknown> = { text: cleanText, audience };
      if (scheduleAt) body.runAt = new Date(scheduleAt).toISOString();
      await adm("broadcasts", { method: "POST", body });
      setCreateOpen(false); setText(""); setAudience("all"); setScheduleAt("");
      notify(scheduleAt ? "Schedule created" : "Draft created");
      reloadBroadcasts();
    } catch (e: any) { notify(e?.message ?? "Failed to create", true); }
    finally { setBusy(false); }
  }

  async function start(id: number) {
    try { await adm(`broadcasts/${id}/start`, { method: "POST" }); notify("Broadcast started"); reloadBroadcasts(); }
    catch (e: any) { notify(e?.message ?? "Could not start", true); }
  }
  async function cancel(id: number) {
    try { await adm(`broadcasts/${id}/cancel`, { method: "POST" }); notify("Broadcast cancelled"); reloadBroadcasts(); }
    catch (e: any) { notify(e?.message ?? "Could not cancel", true); }
  }

  return (
    <div className="stack">
      <Head title="Broadcast" sub="Text sent to an audience — schedule, preview, cancel, delivery stats" action={write ? <Btn onClick={() => setCreateOpen(true)} tone="primary">New broadcast</Btn> : undefined} />

      <Card title="Audiences">
        <div className="wrap">
          {AUDIENCES.map((a) => <span key={a} className="pill">{a}</span>)}
        </div>
        <p className="muted" style={{ marginTop: 8 }}>
          “all” = active non-blocked users · “premium” = paying premium users · “free” = free or expired · “active” = active in the last 30 days.
        </p>
      </Card>

      <Card title="History" right={<span className="muted">{loading ? "…" : `${items.length} shown`}</span>}>
        {loading ? (
          <><SkeletonCard /><SkeletonCard /></>
        ) : error && !data ? (
          <Empty><span className="errors">{error}</span><div style={{ marginTop: 10 }}><Btn onClick={reloadBroadcasts} tone="primary">Retry</Btn></div></Empty>
        ) : items.length === 0 ? (
          <Empty>No broadcasts yet.</Empty>
        ) : (
          items.map((b) => (
            <div key={b.id} className="row">
              <Grow>
                <div>{b.text.length > 90 ? b.text.slice(0, 90) + "…" : b.text}</div>
                <div className="muted">
                  {b.audience} · {b.createdBy ?? "—"} · {fmtDate(b.createdAt)}
                  {b.effectiveStatus === "scheduled" && b.scheduledFor ? ` · scheduled ${fmtDate(b.scheduledFor)}` : ""}
                </div>
                {b.effectiveStatus !== "draft" && b.effectiveStatus !== "cancelled" ? (
                  <div className="muted">
                    {b.sent} sent · {b.failed} failed · {b.blocked} blocked
                    {b.total ? ` · ${Math.min(100, Math.round((b.sent / b.total) * 100))}% of ${b.total}` : ""}
                  </div>
                ) : null}
                {b.effectiveStatus === "sending" ? <div className="muted" style={{ marginTop: 4 }}>Progress: {b.total ? `${b.sent}/${b.total}` : "—"}</div> : null}
                {b.effectiveStatus === "done" && b.finishedAt ? <div className="muted">Finished {fmtDate(b.finishedAt)}</div> : null}
              </Grow>
              <Pill tone={STATUS_TONE(b.effectiveStatus)}>{b.effectiveStatus}</Pill>
              {write && (b.status === "draft") ? (
                <div className="wrap" style={{ marginTop: 6 }}>
                  <Btn onClick={() => setPreviewFor(b)}>Preview</Btn>
                  <Btn tone="primary" onClick={() => start(b.id)}>Start now</Btn>
                  <Btn onClick={() => cancel(b.id)}>Delete draft</Btn>
                </div>
              ) : null}
              {write && b.status === "sending" ? <Btn onClick={() => cancel(b.id)}>Cancel</Btn> : null}
              {b.effectiveStatus === "done" ? <div className="muted">{b.sent} sent · {b.failed} failed · {b.blocked} blocked</div> : null}
            </div>
          ))
        )}
      </Card>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="New broadcast" note="The message must be ≥ 2 characters. Live HTML allowed (b, i, u, s, a, code, pre, blockquote)." confirmLabel={busy ? "…" : scheduleAt ? "Schedule" : "Create draft"} danger={false} fields={[
        { name: "text", label: "Message", type: "textarea", value: text, placeholder: "Write the message…", required: true, autoFocus: true },
      ]} onConfirm={async (v) => { await create(v.text); }}>
        <p className="muted" style={{ marginTop: 6 }}>Choose the audience:</p>
        <Seg ariaLabel="Audience" current={audience} options={AUDIENCES.map((a) => ({ id: a, label: a }))} onSelect={(id) => setAudience(id)} />
        <div className="field" style={{ marginTop: 12 }}>
          <span className="label">Send at (optional)</span>
          <input type="datetime-local" value={scheduleAt} onChange={(e) => setScheduleAt(e.target.value)} />
          <span className="muted" style={{ fontSize: 11 }}>Leave empty to create a manual draft. Scheduled broadcasts auto-start at that time.</span>
        </div>
      </Modal>

      <Modal open={previewFor !== null} onClose={() => setPreviewFor(null)} title="Preview" note="Preview goes to the admin Telegram ID in the server config — or pass a Telegram ID below." confirmLabel="Send preview" danger fields={[
        { name: "telegramId", label: "Telegram ID to send to", type: "number", placeholder: "Leave blank to send to admin" },
      ]} onConfirm={async (v) => {
        if (!previewFor) return;
        try {
          const body: Record<string, unknown> = { text: previewFor.text };
          const tid = v.telegramId?.trim();
          if (tid) body.telegramId = Number(tid);
          await adm("broadcasts/preview", { method: "POST", body });
          setPreviewFor(null);
          notify("Preview sent");
        } catch (e: any) { notify(e?.message ?? "Preview failed", true); }
      }}>
        <div className="bubble" dangerouslySetInnerHTML={{ __html: renderBubble(previewFor?.text ?? "") }} />
      </Modal>
    </div>
  );
}
