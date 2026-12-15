"use client";

import { useState } from "react";
import { adm, useLoad, cx, Card, Loading, ErrorBox, Pill, fmtDate, statusTone, notify, ConfirmButton } from "../lib";

export function HistoryTab() {
  const [status, setStatus] = useState("");
  const { data, error, loading, reload } = useLoad<any>(`downloads${status ? `?status=${status}` : ""}`);
  const [openId, setOpenId] = useState<number | null>(null);

  const cancel = async (id: number) => {
    try {
      await adm(`downloads/${id}/cancel`, { method: "POST" });
      notify("Download cancelled");
      reload();
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  if (loading) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  const items = data?.items ?? [];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-lg border border-line bg-bg2 px-3 py-2 text-sm text-ink focus:border-lime focus:outline-none">
          <option value="">All statuses</option>
          <option value="done">done</option>
          <option value="queued">queued</option>
          <option value="processing">processing</option>
          <option value="failed">failed</option>
          <option value="cancelled">cancelled</option>
        </select>
        <p className="ml-auto self-center text-xs text-mute">{items.length} shown</p>
      </div>

      <Card title="Download history">
        {!items.length ? (
          <p className="py-6 text-center text-sm text-mute">No downloads found</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead>
                <tr className="border-b border-line text-[11px] uppercase tracking-[0.12em] text-mute">
                  <th className="px-2 py-2">Track</th>
                  <th className="px-2 py-2">User</th>
                  <th className="px-2 py-2">Provider</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="px-2 py-2">Progress</th>
                  <th className="px-2 py-2">Created</th>
                  <th className="px-2 py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {items.map((row: any) => (
                  <tr key={row.job.id} className={cx("align-middle", openId === row.job.id && "bg-surface2")}>
                    <td className="px-2 py-2.5">
                      <button type="button" onClick={() => setOpenId(openId === row.job.id ? null : row.job.id)} className="max-w-[220px] truncate text-left font-medium hover:text-lime">
                        {row.title}
                      </button>
                      {openId === row.job.id && <p className="mt-1 text-xs text-mute">{row.artist}</p>}
                    </td>
                    <td className="px-2 py-2.5 text-xs">{row.firstName ?? "—"} <span className="font-mono text-mute">@{row.username ?? "-"}</span></td>
                    <td className="px-2 py-2.5 text-xs text-mute">{row.provider}</td>
                    <td className="px-2 py-2.5"><Pill tone={statusTone(row.job.status)}>{row.job.status}</Pill></td>
                    <td className="px-2 py-2.5 font-mono text-xs">{row.job.status === "done" ? "✓" : `${Math.round((row.job.progress ?? 0) * 100)}%`}</td>
                    <td className="px-2 py-2.5 text-xs text-mute whitespace-nowrap">{fmtDate(row.job.createdAt)}</td>
                    <td className="px-2 py-2.5">
                      {(row.job.status === "queued" || row.job.status === "processing") && (
                        <ConfirmButton label="Cancel" confirmLabel="Cancel?" onConfirm={() => cancel(row.job.id)} />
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
}
