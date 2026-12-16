"use client";

import { useState } from "react";
import { adm, fmtStars, type Me } from "../lib/api";
import { notify, Head, Card, Row, Grow, Btn, Pill, Empty, SkeletonCard, ErrList, Field, Switch, useLoad } from "../lib/ui";

interface Plan {
  key: string;
  name: string;
  description: string;
  dailyLimit: number; // -1 = unlimited
  maxFileMb: number;
  maxBitrate: number; // 0 = unlimited
  concurrentJobs: number;
  priority: number;
  priceStars: number;
  durationDays: number;
  active: boolean;
  features: string[];
  sortOrder: number;
}

export default function PlansView({ me, can, reload }: { me: Me; can: (p: string) => boolean; reload: () => void }) {
  const write = can("write");
  const { data, error, loading, reload: reloadPlans } = useLoad<{ items: Plan[] }>("plans", 0, []);
  const [editing, setEditing] = useState<Plan | null>(null);
  const [draft, setDraft] = useState<Partial<Plan>>({});
  const [busy, setBusy] = useState(false);

  const items = data?.items ?? [];

  const [prevEditing, setPrevEditing] = useState(editing);
  if (prevEditing !== editing) {
    setPrevEditing(editing);
    if (editing) setDraft({ ...editing });
  }

  async function save() {
    if (!editing) return;
    const d = { ...editing, ...draft } as Plan;
    if (d.key === "free" && d.dailyLimit < 1) { notify("Free plan must allow at least 1 download/day", true); return; }
    setBusy(true);
    try {
      const res = await adm<Plan>(`plans/${d.key}`, { method: "PUT", body: d });
      setEditing(null);
      notify("Plan saved");
      reloadPlans();
    } catch (e: any) { notify(e?.message ?? "Save failed", true); }
    finally { setBusy(false); }
  }

  async function toggleActive(p: Plan) {
    const next = { ...p, active: !p.active };
    try {
      await adm(`plans/${p.key}`, { method: "PUT", body: next });
      notify(next.active ? "Plan enabled" : "Plan disabled");
      reloadPlans();
    } catch (e: any) { notify(e?.message ?? "Save failed", true); }
  }

  if (loading && !data) return (<div className="stack"><Head title="Premium plans" sub="Limits and pricing" /><Card><SkeletonCard height={140} /><SkeletonCard height={140} /></Card></div>);

  return (
    <div className="stack">
      <Head title="Premium plans" sub="Limits and pricing — free is always limited" />
      {error && !data ? (
        <Card><ErrList errors={[error]} /><div style={{ marginTop: 10 }}><Btn onClick={reloadPlans} tone="primary">Retry</Btn></div></Card>
      ) : items.length === 0 ? (
        <Empty>No plans found.</Empty>
      ) : (
        <div className="stack">
          {items.map((p) => (
            <Card key={p.key}>
              <Row>
                <Grow>
                  <div><b>{p.name}</b> <Pill tone={p.active ? "ok" : ""}>{p.active ? "Active" : "Hidden"}</Pill></div>
                  <div className="muted">{p.description}</div>
                </Grow>
                <div style={{ textAlign: "right" }}>
                  <div className="muted">{p.key === "free" ? "free tier" : `${fmtStars(p.priceStars)}${p.durationDays > 0 ? ` · ${p.durationDays}d` : ""}`}</div>
                  {write ? <Btn onClick={() => setEditing(p)}>Edit</Btn> : null}
                </div>
              </Row>
              <div className="row" style={{ border: 0, minHeight: "auto", paddingBottom: 0 }}>
                <Grow><div className="muted">{p.dailyLimit < 0 ? "Unlimited downloads/day" : `${p.dailyLimit} downloads/day`} · {p.maxFileMb} MB max · {p.maxBitrate > 0 ? `${p.maxBitrate} kbps` : "original quality"} · {p.concurrentJobs} concurrent · priority ${p.priority}</div></Grow>
                <Btn disabled={!write} onClick={() => toggleActive(p)}>{p.active ? "Disable" : "Enable"}</Btn>
              </div>
            </Card>
          ))}
        </div>
      )}

      {editing && (
        <PlanModal plan={editing} draft={draft} setDraft={setDraft} busy={busy} onSave={save} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

function PlanModal({ plan, draft, setDraft, busy, onSave, onClose }: {
  plan: Plan; draft: Partial<Plan>; setDraft: (d: Partial<Plan>) => void;
  busy: boolean; onSave: () => void; onClose: () => void;
}) {
  const d = { ...plan, ...draft } as Plan;
  const featuresText = d.features.join("\n");

  return (
    <dialog open aria-label={`Edit ${plan.name}`} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <form onSubmit={(e) => { e.preventDefault(); void onSave(); }}>
        <h2 style={{ fontSize: 18 }}>Edit {plan.name}</h2>
        <p className="muted">Changes apply to every user on this plan immediately.</p>
        <Field label="Name">
          <input value={d.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} required maxLength={40} />
        </Field>
        <Field label="Description">
          <textarea rows={2} value={d.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} maxLength={200} />
        </Field>
        <div className="grid2">
          <Field label="Daily limit (-1 = unlimited)">
            <input type="number" min={plan.key === "free" ? 1 : -1} max={100000} value={d.dailyLimit} onChange={(e) => setDraft({ ...draft, dailyLimit: Number(e.target.value) })} required />
          </Field>
          <Field label="Max file (MB)">
            <input type="number" min={1} max={2000} value={d.maxFileMb} onChange={(e) => setDraft({ ...draft, maxFileMb: Number(e.target.value) })} required />
          </Field>
          <Field label="Max bitrate (0 = original)">
            <input type="number" min={0} max={320} value={d.maxBitrate} onChange={(e) => setDraft({ ...draft, maxBitrate: Number(e.target.value) })} required />
          </Field>
          <Field label="Concurrent jobs">
            <input type="number" min={1} max={20} value={d.concurrentJobs} onChange={(e) => setDraft({ ...draft, concurrentJobs: Number(e.target.value) })} required />
          </Field>
          <Field label="Priority">
            <input type="number" min={0} max={100} value={d.priority} onChange={(e) => setDraft({ ...draft, priority: Number(e.target.value) })} required />
          </Field>
          <Field label="Price (Stars)">
            <input type="number" min={0} max={100000} disabled={plan.key === "free"} value={plan.key === "free" ? 0 : d.priceStars} onChange={(e) => setDraft({ ...draft, priceStars: Number(e.target.value) })} required />
          </Field>
          <Field label="Duration (days, 0 = lifetime)">
            <input type="number" min={0} max={3650} value={d.durationDays} onChange={(e) => setDraft({ ...draft, durationDays: Number(e.target.value) })} required />
          </Field>
          <Field label="Active">
            <Switch checked={d.active} onChange={(v) => setDraft({ ...draft, active: v })} label="Plan active" />
          </Field>
        </div>
        <Field label="Features (one per line)">
          <textarea rows={5} value={featuresText} maxLength={1200} onChange={(e) => setDraft({ ...draft, features: e.target.value.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 12) })} />
        </Field>
        <div className="grid2">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy}>{busy ? "…" : "Save"}</button>
        </div>
      </form>
    </dialog>
  );
}
