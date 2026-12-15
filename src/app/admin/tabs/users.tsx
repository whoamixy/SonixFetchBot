"use client";

import { useState } from "react";
import { adm, useLoad, cx, Stat, Card, Loading, ErrorBox, Btn, Pill, inputCls, Field, fmtDate, statusTone, notify, useDebounced } from "../lib";
import { X } from "lucide-react";

type UserRow = any;

export function UsersTab() {
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const dq = useDebounced(q, 300);
  const [filter, setFilter] = useState("");
  const [openId, setOpenId] = useState<number | null>(null);
  const url = `users?page=${page}&q=${encodeURIComponent(dq.trim())}${filter ? `&filter=${filter}` : ""}`;
  const { data, error, loading, reload } = useLoad<any>(url);

  const pageSize = data?.pageSize ?? 25;
  const total = data?.total ?? 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Total users" value={total} />
        <Stat label="Premium" value={(data?.items ?? []).filter((u: UserRow) => u.plan !== "free" && u.premiumUntil > new Date().toISOString()).length} tone="ok" />
        <Stat label="Restricted" value={(data?.items ?? []).filter((u: UserRow) => u.status === "restricted").length} tone="bad" />
        <Stat label="Page size" value={pageSize} />
      </div>

      <Card title="Users">
        <div className="mb-3 flex flex-wrap gap-2">
          <input className={cx(inputCls, "max-w-xs")} placeholder="Search name, @username or Telegram ID" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search users" />
          <select className={cx(inputCls, "max-w-[220px]")} value={filter} onChange={(e) => { setFilter(e.target.value); setPage(1); }}>
            <option value="">All users</option>
            <option value="premium">Premium</option>
            <option value="restricted">Restricted</option>
            <option value="admins">Admins</option>
          </select>
        </div>

        {loading ? <Loading /> : error ? <ErrorBox message={error} onRetry={reload} /> : !data?.items?.length ? (
          <p className="py-8 text-center text-sm text-mute">No users found</p>
        ) : (
          <ul className="divide-y divide-white/5">
            {data.items.map((u: UserRow) => (
              <li key={u.id}>
                <button onClick={() => setOpenId(u.id === openId ? null : u.id)} className="flex w-full flex-wrap items-center gap-3 py-3 text-left hover:bg-surface2">
                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-lime/15 text-sm font-bold text-lime">{(u.firstName ?? u.username ?? "?")[0]?.toUpperCase()}</div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{u.firstName ?? "—"} <span className="font-mono text-xs text-mute">@{u.username ?? "-"}</span></p>
                    <p className="truncate text-xs text-mute">id {u.telegramId} · seen {fmtDate(u.lastSeenAt)}</p>
                  </div>
                  <Pill tone={u.plan === "free" ? "slate" : "lime"}>{u.plan}</Pill>
                  {u.status === "restricted" && <Pill tone="red">restricted</Pill>}
                  {u.premiumUntil && new Date(u.premiumUntil) > new Date() && <Pill tone="green">premium until {new Date(u.premiumUntil).toLocaleDateString()}</Pill>}
                  <span className="text-mute">›</span>
                </button>
                {openId === u.id && <UserDetail userId={u.id} onChanged={reload} onClose={() => setOpenId(null)} />}
              </li>
            ))}
          </ul>
        )}

        {total > pageSize && (
          <div className="mt-3 flex items-center justify-between text-sm text-mute">
            <span>Page {page} of {Math.ceil(total / pageSize)} ({total})</span>
            <div className="flex gap-2">
              <Btn small onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>Prev</Btn>
              <Btn small onClick={() => setPage((p) => p + 1)} disabled={page * pageSize >= total}>Next</Btn>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

function UserDetail({ userId, onChanged, onClose }: { userId: number; onChanged: () => void; onClose: () => void }) {
  const { data, error, loading, reload } = useLoad<any>(`users/${userId}`);
  const [limit, setLimit] = useState("");
  const [grantDays, setGrantDays] = useState("30");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const doPatch = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      await adm(`users/${userId}`, { method: "PATCH", body });
      notify("User updated");
      onChanged();
      await reload();
    } catch (e: any) {
      notify(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  const u = data?.user;
  if (!u) return <p className="py-4 text-center text-sm text-mute">User not found</p>;

  return (
    <div className="rounded-xl border border-line bg-bg2 p-4 my-3">
      <div className="mb-3 flex items-center justify-between">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-mute">User · #{u.id}</p>
        <button onClick={onClose} aria-label="Close user" className="grid h-7 w-7 place-items-center rounded-lg text-mute hover:bg-surface2 hover:text-ink">
          <X size={14} />
        </button>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <p className="text-xs text-mute">Status</p>
          <p className="mt-1 flex items-center gap-2 text-sm font-medium">
            {u.status === "restricted" ? <Pill tone="red">restricted</Pill> : <Pill tone="green">active</Pill>}
            {u.restrictedReason && <span className="truncate text-xs text-mute">{u.restrictedReason}</span>}
          </p>
        </div>
        <div>
          <p className="text-xs text-mute">Plan / premium</p>
          <p className="mt-1 text-sm">{u.plan}{u.premiumUntil ? ` · until ${new Date(u.premiumUntil).toLocaleDateString()}` : ""}</p>
        </div>
      </div>

      <div className="mt-4 grid gap-3">
        <Field label="Custom daily limit (overrides plan; 0 = free limit)">
          <input className={inputCls} type="number" min={0} max={100000} placeholder={u.plan} value={limit} onChange={(e) => setLimit(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Btn small disabled={busy} onClick={() => doPatch({ customDailyLimit: limit === "" ? null : Number(limit) })}>Apply limit</Btn>
          {u.status === "restricted" ? (
            <Btn small tone="default" disabled={busy} onClick={() => doPatch({ status: "active" })}>Unrestrict</Btn>
          ) : (
            <Btn small tone="default" disabled={busy} onClick={() => doPatch({ status: "restricted", reason: reason || "manual" })}>Restrict</Btn>
          )}
        </div>
      </div>

      <div className="mt-4 grid gap-3">
        <Field label="Grant premium (days)">
          <input className={inputCls} type="number" min={1} max={3650} value={grantDays} onChange={(e) => setGrantDays(e.target.value)} />
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Btn small tone="primary" disabled={busy} onClick={() => doPatch({ grantPremiumDays: Number(grantDays) || 30 })}>Grant premium</Btn>
          <Btn small tone="danger" disabled={busy} onClick={() => doPatch({ revokePremium: true })}>Revoke premium</Btn>
        </div>
      </div>

      {u.status !== "restricted" && (
        <Field label="Restriction reason" hint="Required when restricting this user.">
          <input className={inputCls} placeholder="reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      )}

      {data.downloads?.length > 0 && (
        <div className="mt-4">
          <p className="mb-1 text-xs text-mute">Recent downloads ({data.downloads.length})</p>
          <ul className="max-h-40 divide-y divide-white/5 overflow-y-auto rounded-xl border border-line bg-surface text-xs">
            {data.downloads.map((d: any) => (
              <li key={d.job.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <span className="truncate">{d.title} — {d.artist}</span>
                <span className={cx("font-mono uppercase", statusTone(d.job.status) === "green" ? "text-lime" : "text-mute")}>{d.job.status}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
