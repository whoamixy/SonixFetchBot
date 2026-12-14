"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useState } from "react";
import { adm, Btn, Card, ErrorBox, Field, fmtDate, inputCls, Loading, Pill, statusTone, Table, Td, useLoad } from "./lib";

type Can = (perm: string) => boolean;

/* --------------------------------------------------------------- Bot config */

const GROUPS: Record<string, { title: string; hint?: string }> = {
  "bot.branding": { title: "Branding", hint: "Name, tagline, support contact and accent color (#hex) used by bot and Mini App." },
  "bot.texts": { title: "Messages", hint: "Telegram HTML allowed (<b>, <i>, <code>). Placeholders: {brand} {name} {tagline}." },
  "bot.buttons": { title: "Button labels" },
  "bot.menu": { title: "Menu options", hint: "Comma-separated, in display order. Available: search, popular, recent, library, quality, premium, donate, settings, help, about." },
  "bot.announcement": { title: "Announcement", hint: "Shown below the welcome message in /start." },
  "bot.notifications": { title: "Notifications" },
  "bot.donation": { title: "Donations", hint: "Amounts are in Telegram Stars (comma-separated)." },
  "app.features": { title: "Features", hint: "Maintenance mode blocks non-admin users. Web guest mode lets people use the Mini App in a browser with Free limits. Downloads enabled/fallback enabled are the live admin kill-switches for the download worker (checked mid-flight)." },
};

function SettingsForm({ k, value, can, onSaved }: { k: string; value: any; can: boolean; onSaved: () => void }) {
  const [form, setForm] = useState<any>(() => JSON.parse(JSON.stringify(value)));
  const [msg, setMsg] = useState("");
  const g = GROUPS[k];
  const save = async () => {
    try { await adm(`settings/${k}`, { method: "PUT", body: form }); setMsg("Saved"); onSaved(); } catch (e: any) { setMsg(`Error: ${e.message}`); }
  };
  return (
    <Card title={g.title} right={msg && <span className="text-xs text-mute">{msg}</span>}>
      {g.hint && <p className="mb-3 text-xs text-mute">{g.hint}</p>}
      <div className="grid gap-3 md:grid-cols-2">
        {Object.entries(form).map(([f, val]) => {
          const set = (x: any) => setForm((s: any) => ({ ...s, [f]: x }));
          if (typeof val === "boolean") return <label key={f} className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={val} disabled={!can} onChange={(e) => set(e.target.checked)} /> {f}</label>;
          if (typeof val === "number") return <Field key={f} label={f}><input className={inputCls} type="number" value={val} disabled={!can} onChange={(e) => set(Number(e.target.value))} /></Field>;
          if (Array.isArray(val)) return <Field key={f} label={f}><input className={inputCls} value={val.join(", ")} disabled={!can} onChange={(e) => set(e.target.value.split(",").map((s) => s.trim()).filter(Boolean).map((s) => (typeof val[0] === "number" ? Number(s) : s)))} /></Field>;
          const long = String(val).length > 60 || f === "text";
          return <div key={f} className={long ? "md:col-span-2" : ""}><Field label={f}>{long ? <textarea className={inputCls} rows={5} value={String(val)} disabled={!can} onChange={(e) => set(e.target.value)} /> : <input className={inputCls} value={String(val)} disabled={!can} onChange={(e) => set(e.target.value)} />}</Field></div>;
        })}
      </div>
      {can && <div className="mt-4"><Btn tone="primary" onClick={save}>Save changes</Btn></div>}
    </Card>
  );
}

export function BotConfig({ can }: { can: Can }) {
  const { data, error, loading, reload } = useLoad<any>("settings");
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  return <div className="space-y-4">{Object.keys(GROUPS).map((k) => <SettingsForm key={k} k={k} value={data[k]} can={can("write")} onSaved={reload} />)}</div>;
}

/* --------------------------------------------------- Subscriptions/payments */

function PlanEditor({ plan, can, onSaved }: { plan: any; can: boolean; onSaved: () => void }) {
  const [f, setF] = useState<any>({ ...plan, features: plan.features.join("\n") });
  const [msg, setMsg] = useState("");
  const num = (k: string, label: string, hint?: string) => <Field label={label} hint={hint}><input className={inputCls} type="number" value={f[k]} disabled={!can || (plan.key === "free" && k === "priceStars")} onChange={(e) => setF({ ...f, [k]: Number(e.target.value) })} /></Field>;
  return (
    <Card title={`Plan: ${plan.key}`} right={<span className="text-xs text-mute">{msg}</span>}>
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Name"><input className={inputCls} value={f.name} disabled={!can} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="md:col-span-2"><Field label="Description"><input className={inputCls} value={f.description} disabled={!can} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field></div>
        {num("dailyLimit", "Daily downloads", plan.key === "free" ? "Free is always limited" : "-1 = unlimited")}
        {num("maxFileMb", "Max file size (MB)")}
        {num("maxBitrate", "Max conversion bitrate (kbps)", "0 = original quality")}
        {num("concurrentJobs", "Concurrent downloads")}
        {num("priority", "Queue priority", "higher is processed first")}
        {num("priceStars", "Price (Stars)")}
        {num("durationDays", "Duration (days)")}
        <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" className="h-4 w-4" checked={f.active} disabled={!can} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active</label>
        <div className="md:col-span-3"><Field label="Feature bullets (one per line)"><textarea className={inputCls} rows={4} value={f.features} disabled={!can} onChange={(e) => setF({ ...f, features: e.target.value })} /></Field></div>
      </div>
      {can && <div className="mt-4"><Btn tone="primary" onClick={async () => { try { await adm(`plans/${plan.key}`, { method: "PUT", body: { ...f, features: f.features.split("\n").map((s: string) => s.trim()).filter(Boolean) } }); setMsg("Saved"); onSaved(); } catch (e: any) { setMsg(`Error: ${e.message}`); } }}>Save plan</Btn></div>}
    </Card>
  );
}

export function Subscriptions({ can }: { can: Can }) {
  const plans = useLoad<any>("plans");
  const [status, setStatus] = useState("");
  const pay = useLoad<any>(`payments?status=${status}`);
  return (
    <div className="space-y-4">
      {plans.error ? <ErrorBox message={plans.error} onRetry={plans.reload} /> : plans.loading && !plans.data ? <Loading /> : plans.data.items.map((p: any) => <PlanEditor key={p.key} plan={p} can={can("write")} onSaved={plans.reload} />)}
      <Card title="Payments & transactions" right={<select className={`${inputCls} !w-auto`} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All</option>{["pending", "paid", "refunded"].map((s) => <option key={s}>{s}</option>)}</select>}>
        {pay.error ? <ErrorBox message={pay.error} onRetry={pay.reload} /> : pay.loading && !pay.data ? <Loading /> : (
          <Table head={["When", "User", "Type", "Amount", "Charge ID", "Status", ""]} empty="No payments yet">
            {pay.data.items.map(({ p, username, firstName }: any) => (
              <tr key={p.id}>
                <Td className="text-xs">{fmtDate(p.paidAt ?? p.createdAt)}</Td>
                <Td>{firstName ?? username ?? p.userId}</Td>
                <Td>{p.kind}{p.planKey ? ` · ${p.planKey}` : ""}{p.donorPublic ? " · public donor" : ""}</Td>
                <Td>Stars {p.amount}</Td>
                <Td className="font-mono text-[10px] text-mute">{p.chargeId ? p.chargeId.slice(0, 16) + "…" : "–"}</Td>
                <Td><Pill tone={statusTone(p.status)}>{p.status}</Pill></Td>
                <Td>{can("refund") && p.status === "paid" && <Btn small tone="danger" onClick={async () => { if (!confirm("Refund this payment via Telegram? Premium time is rolled back.")) return; try { await adm(`payments/${p.id}/refund`, { method: "POST", body: {} }); } catch (e: any) { alert(e.message); } void pay.reload(); }}>Refund</Btn>}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}

/* --------------------------------------------------------------- Broadcast */

export function Broadcast({ can }: { can: Can }) {
  const { data, error, loading, reload } = useLoad<any>("broadcasts", 4000);
  const [text, setText] = useState("");
  const [audience, setAudience] = useState("all");
  const [tgId, setTgId] = useState("");
  const [msg, setMsg] = useState("");
  const run = async (fn: () => Promise<any>, ok: string) => { try { await fn(); setMsg(ok); await reload(); } catch (e: any) { setMsg(`Error: ${e.message}`); } };
  return (
    <div className="space-y-4">
      {can("broadcast") && (
        <Card title="New announcement">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-3">
              <Field label="Message (Telegram HTML)"><textarea className={inputCls} rows={6} maxLength={3500} value={text} onChange={(e) => setText(e.target.value)} placeholder=" <b>New feature!</b> …" /></Field>
              <Field label="Audience"><select className={inputCls} value={audience} onChange={(e) => setAudience(e.target.value)}><option value="all">All users</option><option value="premium">Premium users</option><option value="free">Free users</option><option value="active">Active in last 30 days</option></select></Field>
              <Field label="Preview recipient (Telegram ID)" hint="Defaults to the first ADMIN_TELEGRAM_IDS entry"><input className={inputCls} value={tgId} onChange={(e) => setTgId(e.target.value)} inputMode="numeric" /></Field>
              <div className="flex flex-wrap gap-2">
                <Btn disabled={text.length < 2} onClick={() => run(() => adm("broadcasts/preview", { body: { text, telegramId: tgId ? Number(tgId) : undefined } }), "Preview sent to Telegram")}>Send preview</Btn>
                <Btn tone="primary" disabled={text.length < 2} onClick={() => run(async () => { await adm("broadcasts", { body: { text, audience } }); setText(""); }, "Draft created — start it below")}>Save as draft</Btn>
              </div>
              {msg && <p className="text-xs text-mute" role="status">{msg}</p>}
            </div>
            <div>
              <p className="mb-1 text-xs font-medium text-mute">Preview (rendered as plain text; Telegram will render formatting)</p>
              <div className="min-h-[140px] whitespace-pre-wrap break-words rounded-2xl bg-bg p-4 text-sm text-ink">{text.replace(/<[^>]+>/g, "") || "Your message preview…"}</div>
              <p className="mt-2 text-xs text-mute">Delivery is throttled to ~25 messages/second and automatically honours Telegram rate-limit responses. Users who blocked the bot are skipped and flagged.</p>
            </div>
          </div>
        </Card>
      )}
      <Card title="Broadcast history">
        {error ? <ErrorBox message={error} onRetry={reload} /> : loading && !data ? <Loading /> : (
          <Table head={["Created", "Audience", "Message", "Status", "Delivery", ""]} empty="No broadcasts yet">
            {data.items.map((b: any) => (
              <tr key={b.id}>
                <Td className="text-xs">{fmtDate(b.createdAt)}<div className="text-mute">{b.createdBy}</div></Td>
                <Td>{b.audience}</Td>
                <Td className="max-w-[260px] truncate">{b.text.replace(/<[^>]+>/g, "")}</Td>
                <Td><Pill tone={statusTone(b.status)}>{b.status}</Pill></Td>
                <Td className="text-xs">{b.total ? `${b.sent + b.failed + b.blocked}/${b.total} delivered` : "–"} · sent {b.sent} · failed {b.failed} · blocked {b.blocked}</Td>
                <Td>{can("broadcast") && <div className="flex gap-1">{b.status === "draft" && <Btn small tone="primary" onClick={() => confirm("Send this announcement to the selected audience now?") && run(() => adm(`broadcasts/${b.id}/start`, { method: "POST", body: {} }), "Broadcast started")}>Send</Btn>}{["draft", "sending"].includes(b.status) && <Btn small onClick={() => run(() => adm(`broadcasts/${b.id}/cancel`, { method: "POST", body: {} }), "Cancelled")}>Cancel</Btn>}</div>}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}

/* -------------------------------------------------------------------- Logs */

export function Logs() {
  const [category, setCategory] = useState("");
  const [level, setLevel] = useState("");
  const [q, setQ] = useState("");
  const { data, error, loading, reload } = useLoad<any>(`logs?category=${category}&level=${level}&q=${encodeURIComponent(q)}`, 8000);
  const cats = ["app", "error", "admin", "download", "provider", "security", "worker", "payment", "bot"];
  return (
    <Card title="Logs & monitoring">
      <div className="mb-3 flex flex-wrap gap-2">
        <select className={`${inputCls} !w-auto`} value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category"><option value="">All categories</option>{cats.map((c) => <option key={c}>{c}</option>)}</select>
        <select className={`${inputCls} !w-auto`} value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Level"><option value="">All levels</option>{["info", "warn", "error"].map((c) => <option key={c}>{c}</option>)}</select>
        <input className={`${inputCls} max-w-xs`} placeholder="Search message" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search logs" />
        <Btn small onClick={reload}>Refresh</Btn>
      </div>
      {error ? <ErrorBox message={error} onRetry={reload} /> : loading && !data ? <Loading /> : (
        <Table head={["Time", "Level", "Category", "Message", "Details"]} empty="No log entries">
          {data.items.map((l: any) => (
            <tr key={l.id}>
              <Td className="whitespace-nowrap text-xs">{fmtDate(l.createdAt)}</Td>
              <Td><Pill tone={l.level === "error" ? "red" : l.level === "warn" ? "amber" : "slate"}>{l.level}</Pill></Td>
              <Td>{l.category}</Td>
              <Td>{l.message}</Td>
              <Td className="max-w-[300px] truncate font-mono text-[11px] text-mute" >{l.meta ? JSON.stringify(l.meta) : ""}</Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ System */

export function System({ can }: { can: Can }) {
  const { data, error, loading, reload } = useLoad<any>("system", 20000);
  const admins = useLoad<any>(can("superadmin") ? "admins" : null);
  const [msg, setMsg] = useState("");
  const [nu, setNu] = useState({ username: "", password: "", role: "admin" });
  const run = async (fn: () => Promise<any>, ok: string) => { try { const r = await fn(); setMsg(typeof ok === "string" ? ok : JSON.stringify(r)); await reload(); } catch (e: any) { setMsg(`Error: ${e.message}`); } };
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  const c = data.config;
  const check = (ok: boolean, label: string, fix: string) => <li key={label} className="flex items-start justify-between gap-3 py-2"><span>{label}</span>{ok ? <Pill tone="green">configured</Pill> : <Pill tone="amber">{fix}</Pill>}</li>;
  return (
    <div className="space-y-4">
      {msg && <div className="rounded-lg bg-surface2 px-3 py-2 text-sm" role="status">{msg}</div>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Configuration (values are never shown)">
          <ul className="divide-y divide-[rgba(255,255,255,0.06)] text-sm">
            {check(c.telegramBotToken, "TELEGRAM_BOT_TOKEN", "missing")}
            {check(c.telegramWebhookSecret, "TELEGRAM_WEBHOOK_SECRET", "missing")}
            {check(!!c.appUrl, `APP_URL ${c.appUrl ?? ""}`, "missing")}
            {check(c.sessionSecret, "SESSION_SECRET", "recommended")}
            {check(c.adminTelegramIds > 0, "ADMIN_TELEGRAM_IDS", "recommended")}
            {check(c.jamendoClientId, "JAMENDO_CLIENT_ID", "optional")}
            {check(data.ffmpeg, "ffmpeg (quality conversion)", "not installed")}
          </ul>
          <p className="mt-3 text-xs text-mute">Storage: {c.storageDir} · Worker: {c.workerEnabled ? `enabled (concurrency ${c.workerConcurrency})` : "disabled in this process"} · Env: {c.nodeEnv}</p>
        </Card>
        <Card title="Telegram bot & webhook">
          <div className="space-y-2 text-sm">
            <p>Bot: {data.bot ? (data.bot.error ? <Pill tone="red">{data.bot.error}</Pill> : <Pill tone="green">@{data.bot.username}</Pill>) : <Pill tone="amber">no token</Pill>}</p>
            <p>Webhook URL: <span className="break-all text-ink">{data.webhook?.url || "not set"}</span></p>
            {data.webhook && !data.webhook.error && <p>Pending updates: {data.webhook.pending}{data.webhook.lastError && <span className="text-bad"> · last error: {data.webhook.lastError}</span>}</p>}
            <p className="text-xs text-mute">Target: {data.webhookTarget ?? "set APP_URL first"}</p>
          </div>
          {can("superadmin") && <div className="mt-4 flex flex-wrap gap-2"><Btn tone="primary" onClick={() => run(() => adm("system/webhook", { body: { action: "set" } }), "Webhook and commands configured ")}>Set webhook</Btn><Btn onClick={() => run(() => adm("system/webhook", { body: { action: "delete" } }), "Webhook removed")}>Remove webhook</Btn></div>}
        </Card>
        <Card title="Background workers">
          {data.workers.length ? data.workers.map((w: any) => <p key={w.instance} className="py-1 text-sm">Worker <b>{w.instance}</b> — <Pill tone={w.alive ? "green" : "red"}>{w.alive ? "alive" : "stale"}</Pill> · {w.processed} processed · last seen {fmtDate(w.lastSeen)}</p>) : <p className="text-sm text-amber">No worker heartbeat. Downloads will stay queued. Check WORKER_ENABLED and the worker service logs.</p>}
          {can("write") && <div className="mt-4"><Btn onClick={() => run(() => adm("system/cleanup", { body: {} }), "Cleanup finished")}>Run cleanup now</Btn></div>}
        </Card>
        {can("superadmin") && (
          <Card title="Admin team">
            {admins.data && <Table head={["User", "Role", "Last login", ""]}>{admins.data.items.map((a: any) => <tr key={a.id}><Td>{a.username} {a.disabled && <Pill tone="red">disabled</Pill>}</Td><Td>{a.role}</Td><Td className="text-xs">{fmtDate(a.lastLoginAt)}</Td><Td><Btn small onClick={async () => { await adm(`admins/${a.id}`, { method: "PATCH", body: { disabled: !a.disabled } }).catch((e) => alert(e.message)); void admins.reload(); }}>{a.disabled ? "Enable" : "Disable"}</Btn></Td></tr>)}</Table>}
            <div className="mt-4 grid grid-cols-3 gap-2">
              <input className={inputCls} placeholder="username" value={nu.username} onChange={(e) => setNu({ ...nu, username: e.target.value })} aria-label="New admin username" />
              <input className={inputCls} type="password" placeholder="password (10+)" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} aria-label="New admin password" autoComplete="new-password" />
              <select className={inputCls} value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value })} aria-label="Role"><option value="support">support (read-only)</option><option value="admin">admin</option><option value="superadmin">superadmin</option></select>
            </div>
            <div className="mt-2"><Btn tone="primary" onClick={async () => { try { await adm("admins", { body: nu }); setNu({ username: "", password: "", role: "admin" }); void admins.reload(); } catch (e: any) { setMsg(`Error: ${e.message}`); } }}>Add admin</Btn></div>
          </Card>
        )}
      </div>
    </div>
  );
}
