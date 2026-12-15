"use client";

import { useState } from "react";
import { adm, useLoad, cx, Stat, Card, Loading, ErrorBox, Btn, Pill, inputCls, Field, notify } from "../lib";

export function PlansTab() {
  const { data, error, loading, reload } = useLoad<any>("plans");
  if (loading) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  const items = data?.items ?? [];
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
        <Stat label="Plans" value={items.length} />
        <Stat label="Free" value={items.find((p: any) => p.key === "free")?.dailyLimit ?? "—"} sub="daily limit" />
        <Stat label="Unlimited plans" value={items.filter((p: any) => p.dailyLimit < 0).length} tone="ok" sub="unlimited" />
        <Stat label="Active plans" value={items.filter((p: any) => p.active).length} />
      </div>

      {items.map((p: any) => (
        <PlanCard key={p.key} plan={p} onSaved={reload} />
      ))}
    </div>
  );
}

function PlanCard({ plan, onSaved }: { plan: any; onSaved: () => void }) {
  const [form, setForm] = useState({ ...plan, featuresText: (plan.features ?? []).join("\n") });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const save = async () => {
    setBusy(true);
    setMsg("");
    try {
      const body = {
        name: form.name,
        description: form.description ?? "",
        dailyLimit: Number(form.dailyLimit),
        maxFileMb: Number(form.maxFileMb),
        maxBitrate: Number(form.maxBitrate),
        concurrentJobs: Number(form.concurrentJobs),
        priority: Number(form.priority),
        priceStars: plan.key === "free" ? 0 : Number(form.priceStars),
        durationDays: Number(form.durationDays),
        active: form.active,
        features: form.featuresText.split("\n").map((s: string) => s.trim()).filter(Boolean),
      };
      await adm(`plans/${plan.key}`, { method: "PUT", body });
      setMsg("Saved ✓");
      notify("Plan saved");
      onSaved();
    } catch (e: any) {
      setMsg(e.message);
      notify(e.message, "error");
    } finally {
      setTimeout(() => setMsg(""), 4000);
      setBusy(false);
    }
  };

  const isFree = plan.key === "free";
  return (
    <Card title={`${plan.name}`} right={<Pill tone={plan.active ? "lime" : "slate"}>{plan.active ? "active" : "inactive"}</Pill>}>
      {isFree ? (
        <p className="mb-3 rounded-xl border border-amber/30 bg-amber/10 px-3 py-2 text-xs text-amber">
          The free plan is always limited (daily limit ≥ 1). Premium plans can use <b>-1</b> for unlimited.
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Name">
          <input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Daily limit (-1 = unlimited)">
          <input className={inputCls} type="number" value={form.dailyLimit} onChange={(e) => setForm({ ...form, dailyLimit: e.target.value })} />
        </Field>
        <Field label="Price (stars)">
          <input className={cx(inputCls, isFree && "opacity-50")} type="number" min={0} value={isFree ? 0 : form.priceStars} disabled={isFree} onChange={(e) => setForm({ ...form, priceStars: e.target.value })} />
        </Field>
        <Field label="Max file (MB)">
          <input className={inputCls} type="number" min={1} value={form.maxFileMb} onChange={(e) => setForm({ ...form, maxFileMb: e.target.value })} />
        </Field>
        <Field label="Max bitrate (kbps, 0 = original)">
          <input className={inputCls} type="number" min={0} value={form.maxBitrate} onChange={(e) => setForm({ ...form, maxBitrate: e.target.value })} />
        </Field>
        <Field label="Concurrent jobs">
          <input className={inputCls} type="number" min={1} max={20} value={form.concurrentJobs} onChange={(e) => setForm({ ...form, concurrentJobs: e.target.value })} />
        </Field>
        <Field label="Priority">
          <input className={inputCls} type="number" min={0} max={100} value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} />
        </Field>
        <Field label="Duration (days)">
          <input className={inputCls} type="number" min={0} value={form.durationDays} onChange={(e) => setForm({ ...form, durationDays: e.target.value })} />
        </Field>
        <Field label="Active">
          <button type="button" onClick={() => setForm({ ...form, active: !form.active })} className="tgl mt-1" data-on={form.active}>
            <span className="tgl-thumb" />
          </button>
        </Field>
        <Field label="Description">
          <input className={inputCls} value={form.description ?? ""} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <Field label="Features (one per line)">
          <textarea className={cx(inputCls, "min-h-24 resize-y")} value={form.featuresText} onChange={(e) => setForm({ ...form, featuresText: e.target.value })} />
        </Field>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <Btn tone="primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save plan"}</Btn>
        {msg && <span className={cx("text-sm", msg.includes("✓") ? "text-lime" : "text-bad")}>{msg}</span>}
      </div>
    </Card>
  );
}
