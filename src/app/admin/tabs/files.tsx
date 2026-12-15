"use client";

import { useState } from "react";
import { adm, useLoad, cx, Card, Loading, ErrorBox, Btn, Pill, inputCls, fmtDate, fmtBytes, notify, ConfirmButton, useDebounced } from "../lib";

export function FileManagementTab() {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const dq = useDebounced(q, 300);
  const { data, error, loading, reload } = useLoad<any>(`tracks?q=${encodeURIComponent(dq.trim())}&page=${page}`);

  const toggleHidden = async (id: number, hidden: boolean) => {
    try {
      await adm(`tracks/${id}`, { method: "PATCH", body: { hidden } });
      notify(hidden ? "Track hidden" : "Track restored");
      reload();
    } catch (e: any) {
      notify(e.message, "error");
    }
  };
  const deleteTrack = async (id: number) => {
    try {
      await adm(`tracks/${id}`, { method: "DELETE" });
      notify("Track deleted");
      reload();
    } catch (e: any) {
      notify(e.message, "error");
    }
  };
  const releaseFile = async (id: number) => {
    try {
      await adm(`tracks/${id}/file`, { method: "DELETE" });
      notify("File released (track record kept)");
      reload();
    } catch (e: any) {
      notify(e.message, "error");
    }
  };

  if (loading) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const pageSize = data?.pageSize ?? 25;

  return (
    <div className="flex flex-col gap-4">
      <Card title="Archived tracks" right={<p className="text-xs text-mute">{total} track{total === 1 ? "" : "s"}</p>}>
        <input className={cx(inputCls, "mb-3 max-w-xs")} placeholder="Search archived tracks" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search archived tracks" />
        {!items.length ? (
          <p className="py-6 text-center text-sm text-mute">Nothing in the archive</p>
        ) : (
          <ul className="divide-y divide-white/5">
            {items.map((t: any) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className={cx("truncate text-sm font-medium", t.hidden && "opacity-50")}>{t.title}</p>
                  <p className="truncate text-xs text-mute">
                    {t.artist}{t.album ? ` · ${t.album}` : ""} · {t.provider} · {fmtDate(t.createdAt)}
                    {t.fileSize ? ` · ${fmtBytes(t.fileSize)}` : ""}
                  </p>
                </div>
                <Pill tone={t.hidden ? "slate" : "lime"}>{t.hidden ? "hidden" : "visible"}</Pill>
                <Btn small onClick={() => toggleHidden(t.id, !t.hidden)}>{t.hidden ? "Unhide" : "Hide"}</Btn>
                <ConfirmButton label="Release file" confirmLabel="Release?" onConfirm={() => releaseFile(t.id)} className="text-xs" />
                <ConfirmButton label="Delete" confirmLabel="Delete?" onConfirm={() => deleteTrack(t.id)} className="text-xs" />
              </li>
            ))}
          </ul>
        )}
        {total > pageSize && (
          <div className="mt-3 flex items-center justify-between text-sm text-mute">
            <span>Page {page} of {Math.ceil(total / pageSize)}</span>
            <div className="flex gap-2">
              <Btn small disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Prev</Btn>
              <Btn small disabled={page * pageSize >= total} onClick={() => setPage((p) => p + 1)}>Next</Btn>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
