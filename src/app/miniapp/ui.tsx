"use client";

import { createContext, useContext, type ReactNode } from "react";
import { AlertTriangle, Loader2, Lock, Music, Play, Search } from "lucide-react";
import { fmtDuration, type Config, type Job, type Me, type Track } from "./api";

export type ScreenName = "home" | "search" | "track" | "player" | "downloads" | "history" | "library" | "favorites" | "settings" | "premium" | "profile" | "support" | "about";

export interface AppApi {
  me: Me;
  config: Config;
  refreshMe: () => Promise<void>;
  toast: (msg: string, kind?: "ok" | "error" | "info") => void;
  confirm: (o: { title: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
  push: (name: ScreenName, params?: Record<string, unknown>) => void;
  pop: () => void;
  tab: (name: ScreenName) => void;
  play: (t: Track) => void;
  now: Track | null;
  playing: boolean;
  togglePlay: () => void;
  audio: React.RefObject<HTMLAudioElement | null>;
  jobs: Job[];
  startDownload: (trackId: number, quality?: string) => Promise<void>;
  cancelJob: (id: number) => Promise<void>;
  openLink: (url: string) => void;
  haptic: (kind?: "light" | "success" | "error") => void;
  openInvoice: (link: string) => Promise<string>;
  inTelegram: boolean;
}

export const AppContext = createContext<AppApi>(null as unknown as AppApi);
export const useApp = () => useContext(AppContext);

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden />;
}

export function SkeletonRows({ n = 5 }: { n?: number }) {
  return (
    <div className="space-y-3" role="status" aria-label="Loading">
      {Array.from({ length: n }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="h-14 w-14 shrink-0" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function Empty({ icon, title, hint, action }: { icon?: ReactNode; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="fade-in flex flex-col items-center gap-2 px-6 py-12 text-center">
      <div className="grid h-16 w-16 place-items-center rounded-3xl" style={{ background: "var(--card2)", color: "var(--hint)" }}>
        {icon ?? <Music size={28} />}
      </div>
      <h3 className="mt-2 text-base font-semibold">{title}</h3>
      {hint && (
        <p className="max-w-xs text-sm" style={{ color: "var(--hint)" }}>
          {hint}
        </p>
      )}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="fade-in flex flex-col items-center gap-2 px-6 py-12 text-center" role="alert">
      <div className="grid h-16 w-16 place-items-center rounded-3xl" style={{ background: "color-mix(in srgb, var(--bad) 18%, transparent)", color: "var(--bad)" }}>
        <AlertTriangle size={28} />
      </div>
      <h3 className="mt-2 text-base font-semibold">Something went wrong</h3>
      <p className="max-w-xs text-sm" style={{ color: "var(--hint)" }}>
        {message}
      </p>
      {onRetry && (
        <button className="btn btn-ghost mt-3" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Cover({ src, size = 56, title }: { src?: string | null; size?: number; title?: string }) {
  return (
    <div className="grad relative shrink-0 overflow-hidden" style={{ width: size, height: size, borderRadius: size > 100 ? 24 : 14 }}>
      <div className="absolute inset-0 grid place-items-center text-white/80">
        <Music size={size / 2.6} />
      </div>
      {src && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={title ? `Artwork for ${title}` : ""} loading="lazy" referrerPolicy="no-referrer" className="absolute inset-0 h-full w-full object-cover" onError={(e) => (e.currentTarget.style.display = "none")} />
      )}
    </div>
  );
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "ok" | "warn" | "premium" }) {
  const colors = { neutral: "var(--hint)", ok: "var(--ok)", warn: "var(--warn)", premium: "var(--accent)" }[tone];
  return (
    <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium" style={{ color: colors, background: `color-mix(in srgb, ${colors} 14%, transparent)` }}>
      {children}
    </span>
  );
}

export function TrackRow({ t, onOpen, right }: { t: Track; onOpen: () => void; right?: ReactNode }) {
  const app = useApp();
  return (
    <div className="flex items-center gap-3 rounded-2xl p-1.5 transition active:scale-[.99]" style={{ cursor: "pointer" }}>
      <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={onOpen} aria-label={`Open ${t.title} by ${t.artist}`}>
        <Cover src={t.artworkUrl} title={t.title} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold">{t.title}</span>
          <span className="block truncate text-sm" style={{ color: "var(--hint)" }}>
            {t.artist}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
            <Badge>{fmtDuration(t.durationSec)}</Badge>
            <Badge>{t.provider}</Badge>
            {t.archived && <Badge tone="ok"> instant</Badge>}
            {!t.downloadable && (
              <Badge tone="warn">
                <Lock size={10} /> listen only
              </Badge>
            )}
          </span>
        </span>
      </button>
      {right ??
        (t.playUrl ? (
          <button className="grid h-10 w-10 shrink-0 place-items-center rounded-full grad text-white" aria-label={`Play ${t.title}`} onClick={() => app.play(t)}>
            <Play size={16} fill="currentColor" />
          </button>
        ) : null)}
    </div>
  );
}

export function ProgressBar({ value, indeterminate }: { value: number; indeterminate?: boolean }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full" style={{ background: "var(--card2)" }} role="progressbar" aria-valuenow={indeterminate ? undefined : value} aria-valuemin={0} aria-valuemax={100}>
      <div className={`grad h-full rounded-full transition-all duration-500 ${indeterminate ? "skeleton" : ""}`} style={{ width: `${Math.max(4, value)}%` }} />
    </div>
  );
}

export function Spinner() {
  return <Loader2 className="animate-spin" size={18} />;
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-6">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-bold tracking-tight">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function SearchIcon() {
  return <Search size={18} />;
}

export function Modal({ open, children, onClose, label }: { open: boolean; children: ReactNode; onClose: () => void; label: string }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-4 sm:items-center" role="dialog" aria-modal="true" aria-label={label} onClick={onClose} style={{ background: "rgba(0,0,0,.6)", WebkitBackdropFilter: "blur(4px)", backdropFilter: "blur(4px)" }}>
      <div className="pop card w-full max-w-sm p-5" style={{ background: "var(--bg)" }} onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}
