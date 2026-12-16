"use client";

import { useEffect, useRef, useState } from "react";
import { adm, fmtDate, type Me } from "../lib/api";
import { Head, Card, Row, Grow, Btn, Pill, Empty, SkeletonCard, ErrList, useLoad } from "../lib/ui";

interface LogRow { id: number; level: string; category: string; message: string; meta: Record<string, unknown> | null; createdAt: string }

const CATEGORIES = ["app", "error", "admin", "download", "provider", "security", "worker", "payment", "bot"] as const;
const LEVELS = ["info", "warn", "error"] as const;

function LevelPill({ level }: { level: string }) {
  const tone = level === "error" ? "warn" : level === "warn" ? "" : "ok";
  return <Pill tone={tone}>{level}</Pill>;
}

export default function LogsView({ me, sub }: { me: Me; sub?: string }) {
  const [category, setCategory] = useState<string>("all");
  const [level, setLevel] = useState<string>("all");
  const [q, setQ] = useState("");
  const [qApplied, setQApplied] = useState("");
  const first = useRef(true);

  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const t = setTimeout(() => setQApplied(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  const qs = new URLSearchParams({
    ...(category !== "all" ? { category } : {}),
    ...(level !== "all" ? { level } : {}),
    ...(qApplied ? { q: qApplied } : {}),
  }).toString();

  const { data, error, loading, reload } = useLoad<{ items: LogRow[] }>(`logs${qs ? `?${qs}` : ""}`, 0, [category, level, qApplied]);

  const items = data?.items ?? [];
  const counts = items.reduce<Record<string, number>>((acc, it) => ({ ...acc, [it.level]: (acc[it.level] ?? 0) + 1 }), {});

  return (
    <div className="stack">
      <Head title="Logs" sub={`${items.length} shown · ${counts.error ?? 0} errors · ${counts.warn ?? 0} warnings`} />

      <Card>
        <div className="wrap">
          <input type="search" placeholder="Search logs…" aria-label="Search logs" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: "1 1 220px" }} />
          <span className="muted">Category</span>
          {CATEGORIES.map((c) => (
            <button key={c} type="button" className="chip" aria-pressed={category === c} onClick={() => setCategory((cur) => cur === c ? "all" : c)}>{c}</button>
          ))}
          <span className="muted">Level</span>
          {LEVELS.map((l) => (
            <button key={l} type="button" className="chip" aria-pressed={level === l} onClick={() => setLevel((cur) => cur === l ? "all" : l)}>{l}</button>
          ))}
        </div>
      </Card>

      <Card title="Recent">
        {loading ? (
          <><SkeletonCard /><SkeletonCard /><SkeletonCard /></>
        ) : error && !data ? (
          <Empty><span className="errors">{error}</span><div style={{ marginTop: 10 }}><Btn onClick={reload} tone="primary">Retry</Btn></div></Empty>
        ) : items.length === 0 ? (
          <Empty>No log entries match.</Empty>
        ) : (
          items.map((it) => (
            <Row key={it.id}>
              <Grow>
                <div className="wrap"><LevelPill level={it.level} /><span className="muted">{it.category}</span></div>
                <div style={{ marginTop: 4 }}>{it.message}</div>
                {it.meta ? <div className="muted" style={{ wordBreak: "break-all" }}>{JSON.stringify(it.meta).slice(0, 240)}</div> : null}
                <div className="muted" style={{ marginTop: 2 }}>{fmtDate(it.createdAt)}</div>
              </Grow>
            </Row>
          ))
        )}
      </Card>
    </div>
  );
}
