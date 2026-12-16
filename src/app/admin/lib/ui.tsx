"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { adm, cx } from "./api";
import type { Me } from "./api";

/* ------------------------------------------------------------------ icons */

const PATHS: Record<string, string> = {
  home: '<path d="M4 11l8-7 8 7v8a1 1 0 01-1 1h-5v-6h-4v6H5a1 1 0 01-1-1z"/>',
  users: '<circle cx="12" cy="8" r="4"/><path d="M5 20c1-4 4-5 7-5s6 1 7 5"/>',
  content: '<path d="M4 20l4-1L19 8l-3-3L5 16z"/>',
  updates: '<path d="M12 16V5M7 10l5-5 5 5M5 20h14"/>',
  more: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  bell: '<path d="M6 16v-5a6 6 0 0112 0v5l2 2H4zM10 21h4"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
  plans: '<path d="M4 8l4 4 4-7 4 7 4-4-2 11H6z"/>',
  payments: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18"/>',
  broadcast: '<path d="M4 10v4h3l8 5V5l-8 5zM19 9v6"/>',
  texts: '<path d="M6 3h9l4 4v14H6zM9 12h7M9 16h7"/>',
  emoji: '<circle cx="12" cy="12" r="9"/><path d="M8 14c2 3 6 3 8 0M9 9h.01M15 9h.01"/>',
  quality: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  workers: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  logs: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  admins: '<path d="M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z"/>',
  flags: '<path d="M5 21V4M5 4h12l-2 4 2 4H5"/>',
  settings: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  alert: '<path d="M12 9v4m0 4h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z"/>',
  reload: '<path d="M21 12a9 9 0 11-2.6-6.4M21 3v6h-6"/>',
  play: '<path d="M6 4l14 8-14 8z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  down: '<path d="M12 5v14M19 12l-7 7-7-7"/>',
  updown: '<path d="M8 9l4 4 4-4"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14a2 2 0 002 2h6a2 2 0 002-2l1-14"/>',
  edit: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/>',
  upload: '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  download: '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.5L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.5-6.5A2 2 0 0019.2 4H4.8a2 2 0 00-1.7 1.5z"/>',
  power: '<path d="M18.4 6.6a9 9 0 10-12.8 0M12 2v9"/>',
  sort: '<path d="M3 6h12M3 12h8M3 18h6M18 6v12m0 0l3-3m-3 3l-3-3"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 015 .5c0 1.5-2.5 2-2 3.5m.5 2h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 8h.01M12 12v4"/>',
  star: '<path d="M12 3l2.7 5.7 6.3.9-4.5 4.4 1 6.2L12 17.5 6.5 20.2l1-6.2L3 9.6l6.3-.9z"/>',
  external: '<path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6M15 3h6v6M10 14L21 3"/>',
};

export function Icon({ name, size = 20, className }: { name: string; size?: number; className?: string }) {
  const path = PATHS[name];
  if (!path) return null;
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className={className} aria-hidden="true" strokeWidth={2} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: path }} />
  );
}

/* --------------------------------------------------------------- toasts */

export interface ToastMsg { id: number; message: string; warn: boolean }
let toastSeq = 0;
const toastListeners = new Set<(t: ToastMsg[]) => void>();
let toasts: ToastMsg[] = [];

function emit() { for (const l of toastListeners) l(toasts); }

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function notify(message: string, warn = false) {
  const id = ++toastSeq;
  toasts = [...toasts.slice(-2), { id, message, warn }];
  emit();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toasts = toasts.filter((t) => t.id !== id); emit(); }, 4000);
}

export function useToast() {
  const [t, setT] = useState<ToastMsg[]>(toasts);
  useEffect(() => {
    const l = (x: ToastMsg[]) => setT([...x]);
    toastListeners.add(l);
    return () => { toastListeners.delete(l); };
  }, []);
  return t;
}

export function ToastViewport() {
  const t = useToast();
  return (
    <>
      {t.map((x) => (
        <div key={x.id} className={cx("toast", x.warn && "warn")} role={x.warn ? "alert" : "status"}>{x.message}</div>
      ))}
    </>
  );
}

/* ------------------------------------------------------------ data load */

export interface LoadState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

export function useLoad<T = any>(path: string | null, refreshMs = 0, deps: unknown[] = []): LoadState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const abortRef = useRef<AbortController | null>(null);
  const [nonce, setNonce] = useState(0);

  const depsKey = deps.map((d) => (typeof d === "string" ? d : JSON.stringify(d))).join("|");
  const loadKey = `${path ?? ""}|${refreshMs}|${depsKey}|${nonce}`;
  const [prevKey, setPrevKey] = useState(loadKey);
  if (prevKey !== loadKey) {
    setPrevKey(loadKey);
    setLoading(!!path);
    setError(null);
    setData(null);
  }

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    abortRef.current = controller;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wait = refreshMs;
    const tick = async () => {
      let ok = false;
      try {
        const res = await adm<T>(path, { signal: controller.signal });
        if (cancelled || controller.signal.aborted) return;
        setData(res); setError(null); setLoading(false);
        ok = true;
      } catch (e) {
        if (cancelled || (e as any)?.name === "AbortError") return;
        setError((e as any)?.message ?? "Failed to load"); setLoading(false);
        ok = false;
      }
      wait = ok ? Math.max(refreshMs, 1) : Math.min(wait * 2, 60_000);
      if (document.hidden) { timer = setTimeout(tick, 30_000); return; }
      if (refreshMs > 0) timer = setTimeout(tick, wait);
    };
    void tick();
    return () => { cancelled = true; if (timer) clearTimeout(timer); controller.abort(); };
  }, [path, refreshMs, depsKey, nonce]);

  const reload = useCallback(() => { setNonce((n) => n + 1); }, []);

  return { data, error, loading, reload };
}

/* -------------------------------------------------------------- guards */

let guardFn: (() => boolean) | null = null;
export function setGuard(fn: (() => boolean) | null) { guardFn = fn; }
export function guardActive() { try { return !!guardFn?.(); } catch { return false; } }

export function useGuard(fn: () => boolean) {
  useEffect(() => {
    setGuard(fn);
    return () => setGuard(null);
  }, [fn]);
}

/* ------------------------------------------------------------ components */

export function Card({ title, right, className, children }: { title?: ReactNode; right?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cx("card", className)}>
      {(title || right) && (
        <div className="row" style={{ minHeight: "auto", justifyContent: "space-between", border: 0 }}>
          {typeof title === "string" ? <h2 className="label" style={{ margin: 0 }}>{title}</h2> : title}
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function Pill({ children, tone = "" }: { children: ReactNode; tone?: "" | "ok" | "warn" | "bad" }) {
  const cls = cx("pill", tone === "bad" && "warn", tone === "ok" && "ok", tone === "warn" && "warn");
  return <span className={cls}>{children}</span>;
}

export function Avatar({ name, size = 34 }: { name: string; size?: number }) {
  const initials = (name || "?").trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "?";
  return <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.38 }}>{initials}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="card empty">{children}</div>;
}

export function SkeletonCard({ height = 92 }: { height?: number }) {
  return <div className="skeleton" style={{ height }} />;
}

export function ErrList({ errors }: { errors: string[] }) {
  if (!errors.length) return null;
  return (
    <div className="errors" role="status">
      {errors.map((e, i) => <div key={i}>{e}</div>)}
    </div>
  );
}

export function Head({ title, sub, action, back }: { title: string; sub?: string; action?: ReactNode; back?: string }) {
  return (
    <header className="head">
      {back && (
        <a className="btn icon" href={back} aria-label="Back"><Icon name="back" /></a>
      )}
      <div>
        <h1>{title}</h1>
        {sub && <div className="muted">{sub}</div>}
      </div>
      {action}
    </header>
  );
}

/* ------------------------------------------- buttons with safe async */

export function Btn({
  children, onClick, tone = "default", disabled, type = "button", title, className,
}: {
  children: ReactNode;
  onClick?: () => Promise<unknown> | void;
  tone?: "default" | "primary" | "warn";
  disabled?: boolean;
  type?: "button" | "submit";
  title?: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  async function click() {
    if (disabled || busy || !onClick) return;
    setBusy(true);
    try {
      await onClick();
    } catch (e: any) {
      if (e?.name !== "AbortError") notify(e?.message ?? "Something went wrong", true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type={type} className={cx("btn", tone === "primary" && "primary", tone === "warn" && "warn", className)} disabled={disabled || busy} title={title} aria-busy={busy || undefined} onClick={click}>
      {busy ? "…" : children}
    </button>
  );
}

export function IconBtn({ icon, label, onClick, disabled, title, danger, className }: {
  icon: string; label?: ReactNode; onClick?: () => Promise<unknown> | void; disabled?: boolean; title?: string; danger?: boolean; className?: string;
}) {
  const [busy, setBusy] = useState(false);
  async function click() {
    if (disabled || busy || !onClick) return;
    setBusy(true);
    try { await onClick(); } catch (e: any) { if (e?.name !== "AbortError") notify(e?.message ?? "Something went wrong", true); } finally { setBusy(false); }
  }
  return (
    <button type="button" className={cx("btn icon", danger && "warn", className)} disabled={disabled || busy} title={title ?? (label as string)} aria-label={title ?? (label as string)} onClick={click}>
      {busy ? "…" : <Icon name={icon} />}
    </button>
  );
}

/* --------------------------------------------------------- chips/seg */

export function Seg<T extends string>({ options, current, to, onSelect, ariaLabel }: {
  options: { id: T; label: string }[];
  current: T;
  to?: (id: T) => string;
  onSelect?: (id: T) => void;
  ariaLabel?: string;
}) {
  return (
    <nav className="seg" aria-label={ariaLabel}>
      {options.map((o) =>
        to ? (
          <a key={o.id} href={to(o.id)} aria-current={o.id === current ? "page" : undefined}>{o.label}</a>
        ) : (
          <button key={o.id} aria-pressed={o.id === current ? "true" : undefined} onClick={() => onSelect?.(o.id)}>{o.label}</button>
        ),
      )}
    </nav>
  );
}

export function Chips<T extends string>({ options, current, onSelect, className, ariaLabel }: {
  options: { id: T; label: ReactNode }[];
  current: T | string | null;
  onSelect: (id: T) => void;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <div className={cx("chips", className)} role="group" aria-label={ariaLabel}>
      {options.map((o) => (
        <button key={o.id} type="button" className="chip" aria-pressed={o.id === current ? "true" : undefined} onClick={() => onSelect(o.id)}>{o.label}</button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------- fields/switch */

export function Field({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="field">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="muted">{hint}</span>}
    </label>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" className="switch" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} />
  );
}

/* -------------------------------------------------------------- rows */

export function Row({ children, selected, onClick }: { children: ReactNode; selected?: boolean; onClick?: () => void }) {
  if (onClick) {
    return (
      <button type="button" className="row pick" aria-current={selected ? "page" : undefined} onClick={onClick}>
        {children}
      </button>
    );
  }
  return <div className="row" aria-selected={selected || undefined}>{children}</div>;
}

export function Grow({ children }: { children: ReactNode }) {
  return <span className="grow">{children}</span>;
}

export function Bars({ values, warn = false, className }: { values: number[]; warn?: boolean; className?: string }) {
  const max = Math.max(1, ...values);
  return (
    <div className={cx("bars", warn && "warn", className)} role="img" aria-label={`Daily values: ${values.join(", ")}`}>
      {values.map((v, i) => <i key={i} style={{ height: `${Math.max(4, (v / max) * 100)}%` }} />)}
    </div>
  );
}

export function Meter({ value, max = 100 }: { value: number; max?: number }) {
  const pct = Math.min(100, Math.max(0, (value / Math.max(1, max)) * 100));
  return (
    <div className="meter"><i style={{ width: `${pct}%` }} /></div>
  );
}

export function Alert({ children, action, title }: { children: ReactNode; action?: ReactNode; title?: ReactNode }) {
  return (
    <div className="alert">
      <div className="grow">{title && <b>{title}</b>}{children}</div>
      {action}
    </div>
  );
}

/* -------------------------------------------------------------- modal */

export interface ModalFieldSpec {
  name: string;
  label: string;
  type?: "text" | "number" | "password" | "textarea" | "url" | "date-time" | "select";
  selectOptions?: string[];
  value?: string | number;
  placeholder?: string;
  required?: boolean;
  autoFocus?: boolean;
}

export function Modal({ open, onClose, title, note, confirmLabel = "Confirm", danger, expect, fields, children, onConfirm }: {
  open: boolean;
  onClose: () => void;
  title: string;
  note?: string;
  confirmLabel?: string;
  danger?: boolean;
  expect?: string;
  fields?: ModalFieldSpec[];
  children?: ReactNode;
  onConfirm: (values: Record<string, string>) => Promise<void> | void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [expectValue, setExpectValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);

  useEffect(() => {
    if (!open) return;
    queueMicrotask(() => { dialogRef.current?.showModal(); });
  }, [open]);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      const vals: Record<string, string> = {};
      for (const f of fields ?? []) vals[f.name] = f.value === undefined ? "" : String(f.value);
      setValues(vals);
      setExpectValue("");
      setBusy(false);
    }
  }

  if (!open) return null;

  const expectOk = !expect || expectValue.trim() === expect;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !expectOk) return;
    setBusy(true);
    try {
      await onConfirm(values);
      dialogRef.current?.close(); // fires onClose → parent clears state
    } catch (err: any) {
      if (err?.name !== "AbortError") notify(err?.message ?? "Something went wrong", true);
      setBusy(false);
    }
  }

  function closeDialog() {
    dialogRef.current?.close();
  }

  return (
    <dialog ref={dialogRef} aria-label={title} onCancel={() => { dialogRef.current?.close(); }} onClose={() => onClose()}>
      <form onSubmit={submit}>
        <h2 style={{ fontSize: 18 }}>{title}</h2>
        {note && <p className="muted">{note}</p>}
        {fields?.map((f) => (
          <Field key={f.name} label={f.label}>
            {f.type === "textarea" ? (
              <textarea required={f.required !== false} placeholder={f.placeholder} value={values[f.name] ?? ""} autoFocus={f.autoFocus} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))} />
            ) : f.type === "select" ? (
              <select required={f.required !== false} value={values[f.name] ?? (f.selectOptions?.[0] ?? "")} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}>
                {(f.selectOptions ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : (
              <input
                type={f.type === "number" ? "number" : f.type === "password" ? "password" : f.type === "date-time" ? "datetime-local" : f.type === "url" ? "url" : "text"}
                required={f.required !== false}
                placeholder={f.placeholder}
                value={values[f.name] ?? ""}
                autoFocus={f.autoFocus}
                onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
              />
            )}
          </Field>
        ))}
        {children}
        {expect && (
          <Field label={`Type ${expect} to confirm`}>
            <input required pattern={expect.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} autoComplete="off" value={expectValue} onChange={(e) => setExpectValue(e.target.value)} />
          </Field>
        )}
        <div className="grid2">
          <button type="button" className="btn" onClick={closeDialog}>Cancel</button>
          <button type="submit" className={cx("btn primary", danger && "warn")} disabled={busy || !expectOk}>{busy ? "…" : confirmLabel}</button>
        </div>
      </form>
    </dialog>
  );
}
