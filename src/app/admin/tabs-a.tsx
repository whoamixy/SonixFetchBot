"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useState } from "react";
import { BarChart, ChartLabels, LineChart } from "./charts";
import { adm, Btn, Card, ErrorBox, Field, fmtBytes, fmtDate, inputCls, Loading, Pill, Stat, statusTone, Table, Td, useLoad } from "./lib";

type Can = (perm: string) => boolean;

/* ---------------------------------------------------------------- Overview */

export function Overview() {
  const { data: d, error, loading, reload } = useLoad<any>("stats", 15000);
  if (loading && !d) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  const u = d.users;
  const dl = d.downloads;
  const rate = dl.done + dl.failed ? Math.round((dl.done / (dl.done + dl.failed)) * 100) : 100;
  const workersAlive = d.health.workers.filter((w: any) => w.alive).length;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Total users" value={u.total} sub={`${u.restricted} restricted`} />
        <Stat label="Active (24h)" value={u.active24h} sub={`${u.active7d} in 7 days`} />
        <Stat label="New (7 days)" value={u.new7d} />
        <Stat label="Premium subscribers" value={u.premium} tone="ok" />
        <Stat label="Total downloads" value={dl.total} />
        <Stat label="Successful" value={dl.done} tone="ok" sub={`${rate}% success rate`} />
        <Stat label="Failed" value={dl.failed} tone={dl.failed ? "bad" : undefined} sub={`${dl.cancelled} cancelled`} />
        <Stat label="Active jobs" value={dl.active} sub={`${dl.queued} queued`} tone={dl.active ? "warn" : undefined} />
        <Stat label="Revenue (Stars)" value={`⭐ ${d.payments.premium_stars + d.payments.donation_stars - d.payments.refunded_stars}`} sub={`premium ${d.payments.premium_stars} • donations ${d.payments.donation_stars}`} />
        <Stat label="Refunded" value={`⭐ ${d.payments.refunded_stars}`} />
        <Stat label="Archive" value={d.health.storage.files} sub={`${fmtBytes(d.health.storage.bytes)} used`} />
        <Stat label="Workers online" value={workersAlive} tone={workersAlive ? "ok" : "bad"} sub={workersAlive ? "processing queue" : "no worker heartbeat!"} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Downloads — last 14 days">
          <BarChart data={d.series.downloads} />
          <ChartLabels data={d.series.downloads} />
        </Card>
        <Card title="New users — last 14 days">
          <LineChart data={d.series.newUsers} />
          <ChartLabels data={d.series.newUsers} />
        </Card>
        <Card title="Failed downloads — last 14 days">
          <BarChart data={d.series.failed} color="#f43f5e" />
          <ChartLabels data={d.series.failed} />
        </Card>
        <Card title="Revenue (Stars) — last 14 days">
          <BarChart data={d.series.revenue} color="#f59e0b" />
          <ChartLabels data={d.series.revenue} />
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Provider status" className="lg:col-span-2">
          <Table head={["Provider", "Status", "Latency", "Fail / Req", "Last error"]}>
            {d.providers.map((p: any) => (
              <tr key={p.key}>
                <Td>
                  <span className="font-medium">{p.name}</span> {!p.enabled && <Pill>disabled</Pill>} {!p.configured && <Pill tone="amber">not configured</Pill>}
                </Td>
                <Td><Pill tone={statusTone(p.status)}>{p.status}</Pill></Td>
                <Td>{p.latencyMs != null ? `${p.latencyMs} ms` : "–"}</Td>
                <Td>{p.failures} / {p.requests}</Td>
                <Td className="max-w-[240px] truncate text-xs text-slate-500">{p.lastError ?? ""}</Td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title="System health">
          <ul className="space-y-2 text-sm">
            <li className="flex justify-between"><span>Database</span><Pill tone="green">ok · {d.health.db.latencyMs} ms</Pill></li>
            {d.health.workers.map((w: any) => (
              <li key={w.instance} className="flex justify-between"><span>Worker {w.instance}</span><Pill tone={w.alive ? "green" : "red"}>{w.alive ? `up · ${w.active}/${w.concurrency} busy` : "stale"}</Pill></li>
            ))}
            {!d.health.workers.length && <li className="flex justify-between"><span>Worker</span><Pill tone="red">none</Pill></li>}
            <li className="flex justify-between"><span>Disk free</span><span>{fmtBytes(d.health.storage.diskFreeBytes)}</span></li>
          </ul>
          <h3 className="mb-2 mt-5 text-xs font-semibold uppercase text-slate-500">Top tracks</h3>
          <ol className="space-y-1 text-sm">
            {d.top.map((t: any) => <li key={t.id} className="flex justify-between gap-2"><span className="truncate">{t.title} — {t.artist}</span><span className="text-slate-500">{t.download_count}</span></li>)}
            {!d.top.length && <li className="text-slate-500">No downloads yet</li>}
          </ol>
        </Card>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Users */

export function Users({ can }: { can: Can }) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<number | null>(null);
  const { data, error, loading, reload } = useLoad<any>(`users?q=${encodeURIComponent(q)}&filter=${filter}&page=${page}`);
  if (sel) return <UserDetail id={sel} can={can} onBack={() => { setSel(null); void reload(); }} />;
  return (
    <Card title="Users" right={<span className="text-xs text-slate-500">{data?.total ?? 0} total</span>}>
      <div className="mb-3 flex flex-wrap gap-2">
        <input className={`${inputCls} max-w-xs`} placeholder="Search name, @username or Telegram ID" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search users" />
        <select className={`${inputCls} max-w-[160px]`} value={filter} onChange={(e) => { setFilter(e.target.value); setPage(1); }} aria-label="Filter">
          <option value="">All users</option><option value="premium">Premium</option><option value="restricted">Restricted</option><option value="admins">Admins</option>
        </select>
      </div>
      {error ? <ErrorBox message={error} onRetry={reload} /> : loading && !data ? <Loading /> : (
        <>
          <Table head={["User", "Telegram ID", "Plan", "Status", "Last seen", ""]} empty="No users match">
            {data.items.map((u: any) => (
              <tr key={u.id} className="hover:bg-slate-800/40">
                <Td><div className="font-medium">{u.firstName ?? "—"} {u.isGuest && <Pill>guest</Pill>} {u.role === "admin" && <Pill tone="violet">admin</Pill>}</div><div className="text-xs text-slate-500">{u.username ? `@${u.username}` : ""}</div></Td>
                <Td>{u.telegramId}</Td>
                <Td>{u.plan !== "free" && u.premiumUntil && new Date(u.premiumUntil) > new Date() ? <Pill tone="violet">💎 {u.plan}</Pill> : <Pill>free</Pill>}</Td>
                <Td><Pill tone={statusTone(u.status)}>{u.status}</Pill></Td>
                <Td className="text-xs text-slate-400">{fmtDate(u.lastSeenAt)}</Td>
                <Td><Btn small onClick={() => setSel(u.id)}>Open</Btn></Td>
              </tr>
            ))}
          </Table>
          <Pager page={page} total={data.total} size={data.pageSize} onPage={setPage} />
        </>
      )}
    </Card>
  );
}

export function Pager({ page, total, size, onPage }: { page: number; total: number; size: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="mt-3 flex items-center justify-between text-sm text-slate-400">
      <span>Page {page} / {pages}</span>
      <div className="flex gap-2"><Btn small disabled={page <= 1} onClick={() => onPage(page - 1)}>Prev</Btn><Btn small disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Btn></div>
    </div>
  );
}

function UserDetail({ id, can, onBack }: { id: number; can: Can; onBack: () => void }) {
  const { data, error, loading, reload } = useLoad<any>(`users/${id}`);
  const [msg, setMsg] = useState<string | null>(null);
  const [days, setDays] = useState("30");
  const [limit, setLimit] = useState("");
  const act = async (body: any, ok: string) => {
    try { await adm(`users/${id}`, { method: "PATCH", body }); setMsg(ok); await reload(); } catch (e: any) { setMsg(`Error: ${e.message}`); }
  };
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  const u = data.user;
  const premium = u.plan !== "free" && u.premiumUntil && new Date(u.premiumUntil) > new Date();
  return (
    <div className="space-y-4">
      <Btn small onClick={onBack}>← Back to users</Btn>
      {msg && <div className="rounded-lg bg-slate-800 px-3 py-2 text-sm" role="status">{msg}</div>}
      <Card title={`${u.firstName ?? "User"} ${u.username ? "@" + u.username : ""}`}>
        <div className="grid gap-4 md:grid-cols-2">
          <dl className="space-y-1 text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">Telegram ID</dt><dd>{u.telegramId}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Role</dt><dd>{u.role}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Status</dt><dd><Pill tone={statusTone(u.status)}>{u.status}</Pill> {u.restrictedReason}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Plan</dt><dd>{premium ? `💎 ${u.plan} until ${fmtDate(u.premiumUntil)}` : "free"}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Custom daily limit</dt><dd>{u.customDailyLimit ?? "plan default"}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Favorites</dt><dd>{data.favorites}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Joined / last seen</dt><dd>{fmtDate(u.createdAt)} / {fmtDate(u.lastSeenAt)}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Bot blocked</dt><dd>{u.botBlocked ? "yes" : "no"}</dd></div>
          </dl>
          <div className="space-y-3">
            {can("users:write") && (u.status === "active"
              ? <Btn tone="danger" onClick={() => { const reason = prompt("Reason for restriction (shown to staff only):") ?? ""; void act({ status: "restricted", reason }, "User restricted"); }}>Restrict user</Btn>
              : <Btn tone="primary" onClick={() => act({ status: "active" }, "User unblocked")}>Unblock user</Btn>)}
            {can("write") && (
              <>
                <div className="flex items-end gap-2"><Field label="Grant Premium (days)"><input className={inputCls} value={days} onChange={(e) => setDays(e.target.value)} inputMode="numeric" /></Field><Btn onClick={() => act({ grantPremiumDays: Number(days) }, "Premium granted")}>Grant</Btn>{premium && <Btn tone="danger" onClick={() => act({ revokePremium: true }, "Premium revoked")}>Revoke</Btn>}</div>
                <div className="flex items-end gap-2"><Field label="Custom daily limit" hint="Empty = plan default"><input className={inputCls} value={limit} onChange={(e) => setLimit(e.target.value)} inputMode="numeric" placeholder={String(u.customDailyLimit ?? "")} /></Field><Btn onClick={() => act({ customDailyLimit: limit === "" ? null : Number(limit) }, "Limit updated")}>Save</Btn></div>
              </>
            )}
            {can("superadmin") && <Btn onClick={() => act({ role: u.role === "admin" ? "user" : "admin" }, "Role updated")}>{u.role === "admin" ? "Remove bot-admin role" : "Make bot admin"}</Btn>}
          </div>
        </div>
      </Card>
      <Card title="Download history">
        <Table head={["When", "Track", "Status", "Quality", "Source"]} empty="No downloads">
          {data.downloads.map((x: any) => (
            <tr key={x.job.id}><Td className="text-xs">{fmtDate(x.job.createdAt)}</Td><Td>{x.title} <span className="text-slate-500">— {x.artist}</span></Td><Td><Pill tone={statusTone(x.job.status)}>{x.job.status}</Pill></Td><Td>{x.job.quality}</Td><Td>{x.job.source}</Td></tr>
          ))}
        </Table>
      </Card>
      <Card title="Payments">
        <Table head={["When", "Kind", "Amount", "Status"]} empty="No payments">
          {data.payments.map((p: any) => <tr key={p.id}><Td className="text-xs">{fmtDate(p.createdAt)}</Td><Td>{p.kind}</Td><Td>⭐ {p.amount}</Td><Td><Pill tone={statusTone(p.status)}>{p.status}</Pill></Td></tr>)}
        </Table>
      </Card>
    </div>
  );
}

/* ----------------------------------------------------------------- Archive */

export function Archive({ can }: { can: Can }) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [view, setView] = useState<"archive" | "all" | "dupes">("archive");
  const path = view === "dupes" ? "tracks/duplicates" : `tracks?q=${encodeURIComponent(q)}&page=${page}&archived=${view === "archive" ? 1 : 0}`;
  const { data, error, loading, reload } = useLoad<any>(path);
  const run = async (fn: () => Promise<any>) => { try { await fn(); await reload(); } catch (e: any) { alert(e.message); } };
  const rows = (items: any[]) => items.map((t) => (
    <tr key={t.id} className={t.hidden ? "opacity-50" : ""}>
      <Td><div className="font-medium">{t.title}</div><div className="text-xs text-slate-500">{t.artist}{t.album ? ` • ${t.album}` : ""}</div></Td>
      <Td>{t.provider}</Td>
      <Td className="text-xs">{t.license ?? "–"}</Td>
      <Td className="text-xs">{t.fileHash ? <>{t.fileFormat} {t.fileBitrate ? `${t.fileBitrate}k` : ""} · {fmtBytes(t.fileSize)}<div className="font-mono text-[10px] text-slate-500">{t.fileHash.slice(0, 12)}…</div></> : <Pill>not archived</Pill>}</Td>
      <Td>{t.downloadCount}</Td>
      <Td>
        {can("write") && <div className="flex flex-wrap gap-1">
          <Btn small onClick={() => run(() => adm(`tracks/${t.id}`, { method: "PATCH", body: { hidden: !t.hidden } }))}>{t.hidden ? "Unhide" : "Hide"}</Btn>
          {t.fileHash && <Btn small onClick={() => confirm("Delete the stored audio file? Metadata is kept.") && run(() => adm(`tracks/${t.id}/file`, { method: "DELETE" }))}>Delete file</Btn>}
          <Btn small tone="danger" onClick={() => confirm("Delete this entry and its file?") && run(() => adm(`tracks/${t.id}`, { method: "DELETE" }))}>Remove</Btn>
        </div>}
      </Td>
    </tr>
  ));
  return (
    <Card title="Music archive" right={<div className="flex gap-1">{(["archive", "all", "dupes"] as const).map((v) => <Btn key={v} small tone={view === v ? "primary" : "default"} onClick={() => { setView(v); setPage(1); }}>{v === "archive" ? "Archived" : v === "all" ? "All catalogue" : "Duplicates"}</Btn>)}</div>}>
      {view !== "dupes" && <input className={`${inputCls} mb-3 max-w-xs`} placeholder="Search title, artist, album" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search archive" />}
      {error ? <ErrorBox message={error} onRetry={reload} /> : loading && !data ? <Loading /> : view === "dupes" ? (
        data.groups.length ? data.groups.map((g: any) => (
          <div key={g.hash} className="mb-4"><p className="mb-1 font-mono text-xs text-slate-500">sha256 {g.hash.slice(0, 20)}… — {g.tracks.length} records share one file</p><Table head={["Track", "Provider", "License", "File", "Downloads", ""]}>{rows(g.tracks)}</Table></div>
        )) : <p className="py-8 text-center text-sm text-slate-500">No duplicate records. Identical audio is stored once (content-addressed).</p>
      ) : (
        <><Table head={["Track", "Provider", "License", "File", "Downloads", ""]} empty="No tracks">{rows(data.items)}</Table><Pager page={page} total={data.total} size={data.pageSize} onPage={setPage} /></>
      )}
    </Card>
  );
}

/* --------------------------------------------------------------- Downloads */

export function Downloads({ can }: { can: Can }) {
  const [status, setStatus] = useState("");
  const { data, error, loading, reload } = useLoad<any>(`downloads?status=${status}`, 5000);
  return (
    <Card title="Download activity" right={<select className={`${inputCls} !w-auto`} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status filter"><option value="">All</option>{["queued", "processing", "done", "failed", "cancelled"].map((s) => <option key={s}>{s}</option>)}</select>}>
      {error ? <ErrorBox message={error} onRetry={reload} /> : loading && !data ? <Loading /> : (
        <Table head={["When", "User", "Track", "Status", "Progress", "Info", ""]} empty="No jobs">
          {data.items.map((x: any) => (
            <tr key={x.job.id}>
              <Td className="text-xs">{fmtDate(x.job.createdAt)}</Td>
              <Td>{x.firstName ?? x.username ?? "?"}</Td>
              <Td>{x.title}<div className="text-xs text-slate-500">{x.provider}</div></Td>
              <Td><Pill tone={statusTone(x.job.status)}>{x.job.status}</Pill></Td>
              <Td>{x.job.status === "processing" ? `${x.job.stage} ${x.job.progress}%` : x.job.status === "done" ? fmtBytes(x.job.bytes) : "–"}</Td>
              <Td className="max-w-[220px] truncate text-xs text-rose-300" >{x.job.error}{x.job.attempts > 1 ? ` (attempt ${x.job.attempts})` : ""}</Td>
              <Td>{can("write") && ["queued", "processing"].includes(x.job.status) && <Btn small tone="danger" onClick={async () => { await adm(`downloads/${x.job.id}/cancel`, { method: "POST", body: {} }).catch((e) => alert(e.message)); void reload(); }}>Cancel</Btn>}</Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}

/* --------------------------------------------------------------- Providers */

export function Providers({ can }: { can: Can }) {
  const { data, error, loading, reload } = useLoad<any>("providers");
  const [testing, setTesting] = useState<string | null>(null);
  const [res, setRes] = useState<Record<string, string>>({});
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  const patch = async (key: string, body: any) => { try { await adm(`providers/${key}`, { method: "PATCH", body }); await reload(); } catch (e: any) { alert(e.message); } };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {data.items.map((p: any) => (
        <Card key={p.key} title={p.name} right={<Pill tone={statusTone(p.lastStatus)}>{p.lastStatus}</Pill>}>
          <p className="text-sm text-slate-400">{p.description}</p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {Object.entries(p.capabilities).map(([k, v]) => <Pill key={k} tone={v ? "green" : "slate"}>{v ? "✓" : "✕"} {k}</Pill>)}
          </div>
          {!p.configured && <p className="mt-3 rounded-lg bg-amber-950/50 p-2 text-xs text-amber-300">Not configured: {p.configHint}</p>}
          <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-lg bg-slate-800 p-2"><dt className="text-slate-500">Requests</dt><dd className="text-base font-bold">{p.requests}</dd></div>
            <div className="rounded-lg bg-slate-800 p-2"><dt className="text-slate-500">Failures</dt><dd className="text-base font-bold">{p.failures}</dd></div>
            <div className="rounded-lg bg-slate-800 p-2"><dt className="text-slate-500">Latency</dt><dd className="text-base font-bold">{p.lastLatencyMs ?? "–"}{p.lastLatencyMs != null && "ms"}</dd></div>
          </dl>
          {p.lastError && <p className="mt-3 break-words rounded-lg bg-rose-950/40 p-2 text-xs text-rose-300">Last error: {p.lastError}</p>}
          {res[p.key] && <p className="mt-3 text-xs text-slate-300">{res[p.key]}</p>}
          {can("write") && (
            <div className="mt-4 space-y-3 border-t border-slate-800 pt-3">
              <div className="flex flex-wrap items-end gap-3">
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={p.enabled} onChange={(e) => patch(p.key, { enabled: e.target.checked })} className="h-4 w-4" /> Enabled</label>
                <Field label="Priority (low = first)"><input className={`${inputCls} !w-24`} defaultValue={p.priority} inputMode="numeric" onBlur={(e) => Number(e.target.value) !== p.priority && patch(p.key, { priority: Number(e.target.value) })} /></Field>
                {p.key !== "archive" && <>
                  <Field label="Results limit"><input className={`${inputCls} !w-24`} defaultValue={String(p.config.limit ?? "")} placeholder="auto" inputMode="numeric" onBlur={(e) => e.target.value && patch(p.key, { config: { ...p.config, limit: Number(e.target.value) } })} /></Field>
                  <Field label="Timeout (ms)"><input className={`${inputCls} !w-28`} defaultValue={String(p.config.timeoutMs ?? "")} placeholder="8000" inputMode="numeric" onBlur={(e) => e.target.value && patch(p.key, { config: { ...p.config, timeoutMs: Number(e.target.value) } })} /></Field>
                </>}
              </div>
              <Btn small disabled={testing === p.key} onClick={async () => { setTesting(p.key); try { const r = await adm(`providers/${p.key}/test`, { method: "POST", body: {} }); setRes((s) => ({ ...s, [p.key]: r.ok ? `✅ OK — ${r.results} results in ${r.latencyMs} ms` : `❌ ${r.error}` })); } catch (e: any) { setRes((s) => ({ ...s, [p.key]: `❌ ${e.message}` })); } setTesting(null); await reload(); }}>{testing === p.key ? "Testing…" : "Test connection"}</Btn>
            </div>
          )}
        </Card>
      ))}
    </div>
  );
}
