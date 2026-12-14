"use client";

import { useState } from "react";
import { adm, useLoad, Stat, Card, Loading, ErrorBox, Pill, fmtDate, inputCls, statusTone } from "../lib";

export function SubscriptionTab() {
  const { data, error, loading, reload } = useLoad<any>("users?filter=premium&page=1");
  const [paymentFilter, setPaymentFilter] = useState("");
  const { data: pdata, error: perr, loading: ploading, reload: preload } = useLoad<any>(`payments${paymentFilter ? `?status=${paymentFilter}` : ""}`);

  if (loading || ploading) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;

  const subs = data?.items ?? [];
  const payments = pdata?.items ?? [];

  const refund = async (id: number) => {
    if (!confirm("Refund this payment? This is irreversible.")) return;
    try {
      await adm(`payments/${id}/refund`, { method: "POST" });
      preload();
    } catch (e: any) {
      alert(e.message);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Active premium" value={subs.length} tone="ok" />
        <Stat label="Paid payments (shown)" value={payments.filter((p: any) => p.p.status === "paid").length} />
        <Stat label="Premium stars" value={payments.filter((q: any) => q.p.kind === "premium" && q.p.status === "paid").reduce((s: number, q: any) => s + q.p.amount, 0)} tone="ok" />
        <Stat label="Donation stars" value={payments.filter((q: any) => q.p.kind === "donation" && q.p.status === "paid").reduce((s: number, q: any) => s + q.p.amount, 0)} />
      </div>

      <Card title="Premium subscribers (current page)">
        {!subs.length ? (
          <p className="py-6 text-center text-sm text-mute">No active premium subscribers</p>
        ) : (
          <ul className="divide-y divide-white/5">
            {subs.map((u: any) => (
              <li key={u.id} className="flex flex-wrap items-center gap-3 py-2.5">
                <div className="grid h-9 w-9 place-items-center rounded-full bg-lime/15 text-sm font-bold text-lime">{(u.firstName ?? u.username ?? "?")[0]?.toUpperCase()}</div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{u.firstName ?? "—"} <span className="font-mono text-xs text-mute">@{u.username ?? "-"}</span></p>
                  <p className="text-xs text-mute">plan {u.plan}</p>
                </div>
                <Pill tone="green">premium until {u.premiumUntil ? new Date(u.premiumUntil).toLocaleDateString() : "—"}</Pill>
                <button type="button" onClick={() => doRevoke(u.id)} className="text-xs text-mute hover:text-bad">Revoke</button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card
        title="Payments"
        right={
          <select className={inputCls + " max-w-[160px]"} value={paymentFilter} onChange={(e) => setPaymentFilter(e.target.value)}>
            <option value="">All</option>
            <option value="paid">Paid</option>
            <option value="pending">Pending</option>
            <option value="refunded">Refunded</option>
            <option value="failed">Failed</option>
          </select>
        }
      >
        {perr ? (
          <ErrorBox message={perr} onRetry={preload} />
        ) : !payments.length ? (
          <p className="py-6 text-center text-sm text-mute">No payments found</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b border-line text-[11px] uppercase tracking-[0.12em] text-mute">
                  <th className="px-2 py-2">When</th>
                  <th className="px-2 py-2">User</th>
                  <th className="px-2 py-2">Kind</th>
                  <th className="px-2 py-2">Stars</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="px-2 py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {payments.map((row: any) => (
                  <tr key={row.p.id}>
                    <td className="px-2 py-2.5 text-xs text-mute whitespace-nowrap">{fmtDate(row.p.createdAt)}</td>
                    <td className="px-2 py-2.5">{row.firstName ?? "—"} <span className="font-mono text-xs text-mute">@{row.username ?? "-"}</span></td>
                    <td className="px-2 py-2.5 capitalize">{row.p.kind}</td>
                    <td className="px-2 py-2.5 font-mono">{row.p.amount}</td>
                    <td className="px-2 py-2.5">
                      <Pill tone={statusTone(row.p.status)}>{row.p.status}</Pill>
                    </td>
                    <td className="px-2 py-2.5">
                      {row.p.status === "paid" && row.p.kind === "premium" && (
                        <button type="button" onClick={() => refund(row.p.id)} className="text-xs text-mute hover:text-bad">Refund</button>
                      )}
                      {row.p.status === "paid" && row.p.kind === "donation" && (
                        <button type="button" onClick={() => refund(row.p.id)} className="text-xs text-mute hover:text-bad">Refund</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );

  async function doRevoke(userId: number) {
    if (!confirm("Revoke premium for this user?")) return;
    try {
      await adm(`users/${userId}`, { method: "PATCH", body: { revokePremium: true } });
      reload();
    } catch (e: any) {
      alert(e.message);
    }
  }
}
