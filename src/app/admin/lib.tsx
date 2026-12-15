"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

/* -------------------------------------------------- adm (admin API client) */

export async function adm<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api/admin/${path}`, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    credentials: "same-origin",
    headers: opts.body !== undefined ? { "content-type": "application/json" } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? `Request failed (${res.status})`), { status: res.status });
  return data as T;
}

export function useLoad<T = any>(path: string | null, refreshMs = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Monotonic request id: only the latest in-flight load may write state,
  // so stale responses can never overwrite fresh ones (path changes, refresh ticks).
  const reqId = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const id = ++reqId.current;
    try {
      const res = await adm<T>(path);
      if (id !== reqId.current) return;
      setData(res);
      setError(null);
    } catch (e: any) {
      if (id !== reqId.current) return;
      setError(e.message);
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    if (!path) return;
    let active = true;
    const tick = () => { if (active) void load(); };
    tick();
    const t = refreshMs ? setInterval(tick, refreshMs) : undefined;
    return () => { active = false; if (t) clearInterval(t); };
  }, [load, refreshMs, path]);
  return { data, error, loading, reload: load };
}

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/* ---------------------------------------------------------- Cards & layout */

export function Card({ title, right, children, className }: { title?: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx("rounded-2xl border border-line bg-surface p-4 shadow-sm lg:p-5", className)}>
      {(title || right) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">{title}</h2>}
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: string; tone?: "ok" | "bad" | "warn" }) {
  const color = tone === "ok" ? "text-lime" : tone === "bad" ? "text-bad" : tone === "warn" ? "text-amber" : "text-ink";
  return (
    <div className="rounded-2xl border border-line bg-surface p-4">
      <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-mute">{label}</p>
      <p className={cx("mt-1 text-2xl font-bold", color)}>{value}</p>
      {sub && <p className="mt-1 text-xs text-mute">{sub}</p>}
    </div>
  );
}

/* ------------------------------------------------------------- Controls */

export function Btn({
  children, onClick, tone = "default", disabled, small, type = "button", title,
}: {
  children: ReactNode;
  onClick?: () => void;
  tone?: "default" | "primary" | "danger" | "ghost";
  disabled?: boolean;
  small?: boolean;
  type?: "button" | "submit";
  title?: string;
}) {
  const tones = {
    default: "bg-surface2 hover:bg-lift text-ink border border-line",
    primary: "bg-lime hover:bg-lime-soft text-bg border border-transparent",
    danger: "bg-bad/15 hover:bg-bad/25 text-bad border border-bad/30",
    ghost: "text-mute hover:bg-surface2 hover:text-ink",
  };
  return (
    <button
      type={type}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "rounded-lg font-medium transition disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-lime",
        small ? "px-2.5 py-1 text-xs" : "px-3.5 py-2 text-sm",
        tones[tone],
      )}
    >
      {children}
    </button>
  );
}

export const inputCls =
  "w-full rounded-lg border border-line bg-bg2 px-3 py-2 text-base text-ink placeholder:text-mute/60 focus:border-lime focus:outline-none";

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-xs font-medium text-mute">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-mute/80">{hint}</span>}
    </label>
  );
}

export function Pill({ children, tone = "slate" }: { children: ReactNode; tone?: "slate" | "green" | "red" | "amber" | "lime" }) {
  const t = {
    slate: "bg-surface2 text-mute",
    green: "bg-lime/15 text-lime",
    red: "bg-bad/15 text-bad",
    amber: "bg-amber/15 text-amber",
    lime: "bg-lime/15 text-lime",
  }[tone];
  return <span className={cx("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium", t)}>{children}</span>;
}

export const statusTone = (s: string): "green" | "red" | "amber" | "slate" =>
  (({
    done: "green", paid: "green", ok: "green", active: "green",
    failed: "red", error: "red", restricted: "red",
    refunded: "amber", cancelled: "slate",
    queued: "amber", processing: "amber", sending: "amber", pending: "amber",
  }) as any)[s] ?? "slate";

export function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (next: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => !disabled && onChange(!on)} className="tgl" data-on={on}>
      <span className="tgl-thumb" />
    </button>
  );
}

export function Table({ head, children, empty }: { head: string[]; children: ReactNode; empty?: string }) {
  const hasRows = Array.isArray(children) ? children.length > 0 : !!children;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-[11px] uppercase tracking-[0.12em] text-mute">
            {head.map((h) => (
              <th key={h} className="px-2 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[rgba(255,255,255,0.06)]">{children}</tbody>
      </table>
      {!hasRows && <p className="py-8 text-center text-sm text-mute">{empty ?? "Nothing to show"}</p>}
    </div>
  );
}

export const Td = ({ children, className }: { children?: ReactNode; className?: string }) => (
  <td className={cx("px-2 py-2.5 align-middle", className)}>{children}</td>
);

export function Loading() {
  return (
    <div className="py-10 text-center text-sm text-mute" role="status">
      <div className="mx-auto mb-3 h-2 w-2 animate-ping rounded-full bg-lime" />
      Loading
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="rounded-xl border border-bad/40 bg-bad/10 p-4 text-sm text-bad" role="alert">
      {message} {onRetry && <button className="ml-2 underline" onClick={onRetry}>Retry</button>}
    </div>
  );
}

export const fmtDate = (d?: string | null) => (d ? new Date(d).toLocaleString() : "—");
export const fmtBytes = (n?: number | null) =>
  !n ? "—" : n < 1048576 ? `${Math.round(n / 1024)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;

/* ------------------------------------------------------ Toggle row primitive */

export function ToggleRow({ label, hint, on, onChange, disabled }: { label: string; hint?: string; on: boolean; onChange: (next: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg2 p-3.5">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {hint && <p className="mt-0.5 text-xs text-mute">{hint}</p>}
      </div>
      <Toggle on={on} onChange={onChange} label={label} disabled={disabled} />
    </div>
  );
}

/* -------------------------------------------------- debounce + feedback */

/** Debounced string query (avoids firing a request per keystroke). */
export function useDebounced(value: string, delay = 300): string {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return v;
}

/* ------------------------------------------------------ toast notifications */

export interface Toast {
  id: number;
  message: string;
  tone: "ok" | "error";
}

type Listener = (t: Toast) => void;

/** Environment-free toast dispatcher: any tab can fire `notify(...)` without wiring props. */
export function notify(message: string, tone: "ok" | "error" = "ok") {
  window.dispatchEvent(new CustomEvent("admin-toast", { detail: { id: Date.now() + Math.random(), message, tone } }));
}

export function useToast(): (message: string, tone?: "ok" | "error") => void {
  const show = useCallback((message: string, tone: "ok" | "error" = "ok") => notify(message, tone), []);
  return show;
}

/** Lightweight toast container — mount once in AdminApp. Renders nothing when empty. */
export function ToastViewport() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  useEffect(() => {
    const listener = (e: Event) => {
      const t = (e as CustomEvent<Toast>).detail;
      setToasts((cur) => [...cur.slice(-4), t]);
      setTimeout(() => setToasts((cur) => cur.filter((x) => x.id !== t.id)), 3500);
    };
    window.addEventListener("admin-toast", listener);
    return () => window.removeEventListener("admin-toast", listener);
  }, []);
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[100] flex w-full max-w-sm flex-col gap-2 print:hidden">
      {toasts.map((t) => (
        <div key={t.id} role="status" aria-live="polite" className={cx("toast pointer-events-auto flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm shadow-lg", t.tone === "ok" ? "border-lime/30 bg-surface text-ink" : "border-bad/40 bg-surface text-bad")}>
          <span className={cx("h-2 w-2 shrink-0 rounded-full", t.tone === "ok" ? "bg-lime" : "bg-bad")} />
          <span className="min-w-0 break-words">{t.message}</span>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------- two-step confirmation */

/**
 * Reusable two-step confirm button: first press arms it ("Confirm?"), second executes.
 * Prevents accidental double-clicks on destructive actions and removes the need for
 * blocking `confirm()` modals (which the admin must never trigger repeatedly).
 */
export function ConfirmButton({ label, confirmLabel = "Confirm?", onConfirm, className = "", tone = "danger" }: { label: string; confirmLabel?: string; onConfirm: () => void | Promise<void>; className?: string; tone?: "danger" | "default" }) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  const arm = () => {
    setArmed(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setArmed(false), 3000);
  };

  return (
    <button
      type="button"
      onClick={async () => {
        if (!armed) { arm(); return; }
        if (timerRef.current) clearTimeout(timerRef.current);
        setArmed(false);
        setBusy(true);
        try {
          await onConfirm();
        } finally {
          setBusy(false);
        }
      }}
      disabled={busy}
      className={cx(
        "text-xs transition-colors",
        tone === "danger" ? (armed ? "text-bad underline" : "text-mute hover:text-bad") : (armed ? "text-amber underline" : "text-mute hover:text-ink"),
        className,
      )}
    >
      {busy ? "…" : armed ? confirmLabel : label}
    </button>
  );
}

