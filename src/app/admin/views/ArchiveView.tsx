"use client";

import { useEffect, useState } from "react";
import { adm, fmtAge, fmtDate, type Me } from "../lib/api";
import { Head, Card, Row, Grow, Btn, Pill, Chips, Empty, SkeletonCard, ErrList, useLoad } from "../lib/ui";

interface DownloadItem {
  job: { id: number; status: string; quality: string; stage: string; error: string | null; createdAt: string; bytes: number | null; attempts: number };
  title: string;
  artist: string;
  provider: string;
  username: string | null;
  firstName: string | null;
}

interface TrackGroup { hash: string; tracks: { id: number; title: string; artist: string; fileHash: string | null }[] }

const STATUSES = ["done", "failed", "cancelled", "queued", "processing"] as const;

export default function ArchiveView({ me, can, reload }: { me: Me; can: (p: string) => boolean; reload: () => void }) {
  const write = can("write");
  const [filter, setFilter] = useState<string>("all");
  const { data, error, loading, reload: reloadDownloads } = useLoad<{ items: DownloadItem[] }>(`downloads${filter === "all" ? "" : `?status=${filter}`}`, 0, [filter]);

  const [dups, setDups] = useState<TrackGroup[] | null>(null);
  const [dupsError, setDupsError] = useState("");
  useEffect(() => {
    adm<{ groups: TrackGroup[] }>("tracks/duplicates").then((r) => setDups(r.groups)).catch((e) => setDupsError(e?.message ?? "Failed to load duplicates"));
  }, []);

  async function cancel(id: number) {
    await adm(`downloads/${id}/cancel`, { method: "POST" });
    reloadDownloads();
  }

  const items = data?.items ?? [];

  return (
    <div className="stack">
      <Head title="Updates" sub="Recent download activity and archive" />

      <Card>
        <Chips
          ariaLabel="Status"
          current={filter}
          onSelect={(v) => setFilter(v)}
          options={[
            { id: "all", label: "All" },
            ...STATUSES.map((s) => ({ id: s, label: s[0].toUpperCase() + s.slice(1) })),
          ]}
        />
      </Card>

      <Card title="Recent downloads" right={<span className="muted">{loading ? "…" : `${items.length} shown`}</span>}>
        {loading ? (
          <><SkeletonCard /><SkeletonCard /></>
        ) : error && !data ? (
          <Empty><span className="errors">{error}</span><div style={{ marginTop: 10 }}><Btn onClick={reloadDownloads} tone="primary">Retry</Btn></div></Empty>
        ) : items.length === 0 ? (
          <Empty>No downloads{filter !== "all" ? ` with status “${filter}”` : ""} yet.</Empty>
        ) : (
          items.map((it) => (
            <Row key={it.job.id}>
              <Grow>
                <div>{it.title}</div>
                <div className="muted">{it.artist} · {it.username ? `@${it.username}` : it.firstName ?? "—"} · {fmtDate(it.job.createdAt)}</div>
                {it.job.error ? <div className="errors" style={{ marginTop: 4 }}>{it.job.error}</div> : null}
              </Grow>
              <Pill tone={it.job.status === "done" ? "ok" : it.job.status === "failed" ? "warn" : ""}>{it.job.status}</Pill>
              {(it.job.status === "queued" || it.job.status === "processing") && write && (
                <Btn title="Cancel" onClick={() => cancel(it.job.id)}>✕</Btn>
              )}
            </Row>
          ))
        )}
      </Card>

      <Card title="Duplicate files" right={<span className="muted">{dups === null ? "…" : dups.length === 0 ? "none" : `${dups.length} groups`}</span>}>
        {dupsError ? <ErrList errors={[dupsError]} /> : dups === null ? (
          <SkeletonCard height={70} />
        ) : dups.length === 0 ? (
          <Empty>No duplicate archived files.</Empty>
        ) : (
          dups.map((g) => (
            <div key={g.hash} className="row">
              <Grow>
                <div>{g.tracks.length} tracks share the same file</div>
                <div className="muted" style={{ wordBreak: "break-all" }}>{g.hash.slice(0, 20)}…</div>
              </Grow>
              <Pill>{g.tracks.length}×</Pill>
            </div>
          ))
        )}
      </Card>
    </div>
  );
}
