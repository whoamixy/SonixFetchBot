"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Clock, Download, ExternalLink, Gem, Heart, Info, LifeBuoy, Lock, Pause, Play, RotateCcw, RotateCw, Search as SearchIcon, Send, Settings, Shield, Sparkles, Star, X } from "lucide-react";
import { api, ApiFail, fmtBytes, fmtDuration, stripHtml, type Job, type Track } from "./api";
import { formatDailyLimit } from "@/lib/quality";
import { Badge, Cover, Empty, ErrorState, ProgressBar, Section, SkeletonRows, Spinner, TrackRow, useApp } from "./ui";

function useFetch<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const load = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    setError(null);
    try {
      setData(await api<T>(path));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, error, loading, reload: load };
}

const Header = ({ title, sub }: { title: string; sub?: string }) => (
  <div className="mb-4 pt-2">
    <h1 className="text-2xl font-extrabold tracking-tight">{title}</h1>
    {sub && (
      <p className="mt-1 text-sm" style={{ color: "var(--hint)" }}>
        {sub}
      </p>
    )}
  </div>
);

function TrackList({ items, loading, error, reload, empty }: { items?: Track[]; loading: boolean; error: string | null; reload: () => void; empty: ReactNode }) {
  const app = useApp();
  if (loading) return <SkeletonRows />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!items?.length) return <>{empty}</>;
  return (
    <div className="space-y-1.5">
      {items.map((t) => (
        <TrackRow key={t.id} t={t} onOpen={() => app.push("track", { id: t.id })} />
      ))}
    </div>
  );
}

/* ----------------------------------------------------------------- Home */

export function HomeScreen() {
  const app = useApp();
  const { data, loading, error, reload } = useFetch<{ popular: Track[]; recent: Track[]; mine: Job[] }>("home");
  const pct = app.me.dailyLimit > 0 ? Math.min(100, (app.me.usedToday / app.me.dailyLimit) * 100) : 0;
  return (
    <div>
      <div className="pt-2">
        <p className="text-sm" style={{ color: "var(--hint)" }}>
          Welcome back,
        </p>
        <h1 className="text-3xl font-extrabold tracking-tight">
          {app.me.name} {app.me.plan !== "free" && <Gem size={22} className="text-[var(--accent)]" aria-label="Premium member" />}
        </h1>
      </div>

      <button className="card mt-4 flex w-full items-center gap-3 px-4 py-3.5 text-left" style={{ color: "var(--hint)" }} onClick={() => app.tab("search")}>
        <SearchIcon size={18} /> <span>Search songs, artists, albums…</span>
      </button>

      <div className="card mt-4 p-4">
        <div className="flex items-center justify-between text-sm">
          <span className="font-semibold">Today’s downloads</span>
          <span style={{ color: "var(--hint)" }}>
            {app.me.usedToday} / {formatDailyLimit(app.me.dailyLimit)}
          </span>
        </div>
        <div className="mt-2">
          <ProgressBar value={pct} />
        </div>
        {app.me.plan === "free" && (
          <button className="mt-3 text-sm font-semibold grad-text" onClick={() => app.tab("premium")}>
            Upgrade for higher limits →
          </button>
        )}
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
        {[
          { n: "downloads" as const, label: "Downloads", icon: <Download size={20} /> },
          { n: "favorites" as const, label: "Favorites", icon: <Heart size={20} /> },
          { n: "history" as const, label: "History", icon: <Clock size={20} /> },
        ].map((x) => (
          <button key={x.n} className="card flex flex-col items-center gap-1.5 py-3" onClick={() => app.push(x.n)}>
            {x.icon}
            {x.label}
          </button>
        ))}
      </div>

      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : (
        <>
          <Section title=" Popular">
            <TrackList items={data?.popular} loading={loading} error={null} reload={reload} empty={<Empty title="Nothing popular yet" hint="Download a track and it will appear here for everyone." />} />
          </Section>
          <Section title=" Instantly available">
            <TrackList items={data?.recent} loading={loading} error={null} reload={reload} empty={<Empty title="Archive is empty" hint="Tracks you download are archived so the next listener gets them instantly." />} />
          </Section>
        </>
      )}
    </div>
  );
}

/* --------------------------------------------------------------- Search */

export function SearchScreen() {
  const app = useApp();
  const [q, setQ] = useState("");
  const [state, setState] = useState<{ loading: boolean; error: string | null; results: Track[] | null; errors: string[]; query: string }>({ loading: false, error: null, results: null, errors: [], query: "" });
  const run = async (query: string) => {
    if (query.trim().length < 2) return app.toast("Type at least 2 characters", "info");
    setState((s) => ({ ...s, loading: true, error: null, query }));
    try {
      const r = await api<{ results: Track[]; errors: string[] }>(`search?q=${encodeURIComponent(query.trim())}`);
      setState({ loading: false, error: null, results: r.results, errors: r.errors, query });
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: e instanceof Error ? e.message : "Search failed" }));
    }
  };
  return (
    <div>
      <Header title="Search" sub="Open-licensed & public-domain music" />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(q);
        }}
        className="sticky top-0 z-10 -mx-1 px-1 pb-3 pt-1"
        style={{ background: "var(--bg)" }}
        role="search"
      >
        <label className="sr-only" htmlFor="q">
          Search music
        </label>
        <div className="search-bar">
          <SearchIcon size={19} className="search-icon" aria-hidden />
          <input
            id="q"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={100}
            placeholder="Title, artist, album…"
            enterKeyHint="search"
            autoFocus
            aria-label="Search music"
          />
          {q.length > 0 && (
            <button
              type="button"
              className="search-clear"
              aria-label="Clear search"
              onClick={() => {
                setQ("");
                // keep focus on the input after clearing
                requestAnimationFrame(() => document.getElementById("q")?.focus());
              }}
            >
              <X size={16} aria-hidden />
            </button>
          )}
          <button type="submit" className="search-submit" aria-label="Search" disabled={state.loading}>
            {state.loading ? <Spinner /> : <SearchIcon size={18} aria-hidden />}
          </button>
        </div>
      </form>
      {state.errors.length > 0 && (
        <p className="mb-2 rounded-xl px-3 py-2 text-xs" style={{ background: "color-mix(in srgb, #f5b942 15%, transparent)", color: "#f5b942" }}>
          Some sources are unavailable right now ({state.errors.join(", ")}). Showing the rest.
        </p>
      )}
      {state.loading ? (
        <SkeletonRows n={6} />
      ) : state.error ? (
        <ErrorState message={state.error} onRetry={() => run(state.query)} />
      ) : state.results === null ? (
        <Empty icon={<SearchIcon size={28} />} title="Find your next favourite" hint="Search by song, artist, album or keywords. Only tracks that may legally be downloaded are offered for download." />
      ) : state.results.length === 0 ? (
        <Empty title="No results" hint={`Nothing found for “${state.query}”. Try other keywords.`} />
      ) : (
        <div className="space-y-1.5">
          <p className="mb-1 text-xs" style={{ color: "var(--hint)" }}>
            {state.results.length} results for “{state.query}”
          </p>
          {state.results.map((t) => (
            <TrackRow key={t.id} t={t} onOpen={() => app.push("track", { id: t.id })} />
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- Track */

export function TrackScreen({ id }: { id: number }) {
  const app = useApp();
  const { data: t, loading, error, reload } = useFetch<Track>(`tracks/${id}`);
  const [quality, setQuality] = useState<string | null>(null);
  const [fav, setFav] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  if (loading) return <SkeletonRows n={3} />;
  if (error || !t) return <ErrorState message={error ?? "Not found"} onRetry={reload} />;
  const q = quality ?? (t.qualities?.some((x) => x.value === app.me.quality) ? app.me.quality : "original");
  const active = app.jobs.find((j) => j.track.id === t.id && (j.status === "queued" || j.status === "processing"));
  const done = app.jobs.find((j) => j.track.id === t.id && j.status === "done");
  const isFav = fav ?? !!t.favorite;
  return (
    <div className="fade-in">
      <div className="flex flex-col items-center pt-2">
        <Cover src={t.artworkUrl} size={200} title={t.title} />
        <h1 className="mt-5 text-center text-2xl font-extrabold tracking-tight">{t.title}</h1>
        <p className="text-center" style={{ color: "var(--hint)" }}>
          {t.artist}
          {t.album ? ` • ${t.album}` : ""}
        </p>
        <div className="mt-3 flex flex-wrap justify-center gap-1.5">
          <Badge>{fmtDuration(t.durationSec)}</Badge>
          <Badge>{t.provider}</Badge>
          {t.sourceQuality && <Badge>{t.sourceQuality}</Badge>}
          {t.archived && <Badge tone="ok"> in archive{t.fileBitrate ? ` • ${t.fileBitrate} kbps` : ""}</Badge>}
        </div>
      </div>

      <div className="mt-5 flex gap-2">
        {t.playUrl && (
          <button className="btn btn-ghost flex-1" onClick={() => { app.play(t); app.push("player"); }}>
            <Play size={18} /> Play
          </button>
        )}
        <button
          className="btn btn-ghost flex-1"
          aria-pressed={isFav}
          onClick={async () => {
            const r = await api<{ favorite: boolean }>(`favorites/${t.id}`, { method: "POST" }).catch(() => null);
            if (r) {
              setFav(r.favorite);
              app.haptic("light");
              app.toast(r.favorite ? "Added to favorites" : "Removed from favorites");
            }
          }}
        >
          <Heart size={18} fill={isFav ? "currentColor" : "none"} color={isFav ? "#7c5cff" : "currentColor"} /> {isFav ? "Saved" : "Favorite"}
        </button>
      </div>

      <div className="card mt-4 p-4">
        <h3 className="mb-2 text-sm font-bold">License & source</h3>
        <p className="text-sm" style={{ color: "var(--hint)" }}>
          {t.license ?? "License not specified"}
        </p>
        <div className="mt-2 flex flex-wrap gap-3 text-sm">
          {t.licenseUrl && (
            <button className="inline-flex items-center gap-1 grad-text font-semibold" onClick={() => app.openLink(t.licenseUrl!)}>
              License <ExternalLink size={13} />
            </button>
          )}
          {t.sourceUrl && (
            <button className="inline-flex items-center gap-1 grad-text font-semibold" onClick={() => app.openLink(t.sourceUrl!)}>
              Source page <ExternalLink size={13} />
            </button>
          )}
        </div>
      </div>

      {t.downloadable ? (
        <div className="mt-4">
          <h3 className="mb-2 text-sm font-bold">Audio quality</h3>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Quality">
            {(t.qualities ?? []).map((o) => (
              <button key={o.value} className="chip" aria-pressed={q === o.value} onClick={() => setQuality(o.value)}>
                {o.label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs" style={{ color: "var(--hint)" }}>
            We never upscale: you only get qualities the source can provide.
          </p>
          {done ? (
            <div className="mt-4 grid grid-cols-2 gap-2">
              {done.fileUrl && (
                <a className="btn btn-primary" href={done.fileUrl} download>
                  <Download size={18} /> Save file
                </a>
              )}
              {app.me.canReceiveInTelegram && (
                <button
                  className="btn btn-ghost"
                  onClick={async () => {
                    try {
                      await api(`downloads/${done.id}/send`, { method: "POST", body: {} });
                      app.toast("Sent to your Telegram chat", "ok");
                    } catch (e) {
                      app.toast(e instanceof Error ? e.message : "Could not send", "error");
                    }
                  }}
                >
                  <Send size={18} /> To chat
                </button>
              )}
            </div>
          ) : active ? (
            <div className="card mt-4 p-4">
              <div className="mb-2 flex justify-between text-sm">
                <span>{stageLabel(active.stage, active.status)}</span>
                <span>{active.progress}%</span>
              </div>
              <ProgressBar value={active.progress} />
              <button className="btn btn-ghost mt-3 w-full" onClick={() => app.cancelJob(active.id)}>
                <X size={16} /> Cancel
              </button>
            </div>
          ) : (
            <button
              className="btn btn-primary mt-4 w-full"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await app.startDownload(t.id, q);
                setBusy(false);
              }}
            >
              {busy ? <Spinner /> : <Download size={18} />} Download
            </button>
          )}
        </div>
      ) : (
        <div className="card mt-4 flex gap-3 p-4 text-sm" style={{ color: "var(--hint)" }}>
          <Lock size={18} className="mt-0.5 shrink-0" />
          <p>Downloading is disabled for this track because its license or source does not permit it. You can still listen (when a preview is available) and open the source page.</p>
        </div>
      )}
    </div>
  );
}

export function stageLabel(stage: string, status: string): string {
  if (status === "queued") return stage === "retrying" ? "Retrying soon…" : "Waiting in queue…";
  return ({ starting: "Starting…", authorizing: "Verifying source…", downloading: "Downloading…", validating: "Validating audio…", tagging: "Tagging & archiving…", cached: "Found in archive", converting: "Converting…", uploading: "Finishing…" } as Record<string, string>)[stage] ?? "Processing…";
}

/* --------------------------------------------------------------- Player */

export function PlayerScreen() {
  const app = useApp();
  const a = app.audio.current;
  const [pos, setPos] = useState(0);
  const [dur, setDur] = useState(0);
  useEffect(() => {
    const el = app.audio.current;
    if (!el) return;
    const tick = () => {
      setPos(el.currentTime);
      setDur(el.duration || 0);
    };
    tick();
    el.addEventListener("timeupdate", tick);
    el.addEventListener("loadedmetadata", tick);
    return () => {
      el.removeEventListener("timeupdate", tick);
      el.removeEventListener("loadedmetadata", tick);
    };
  }, [app.audio, app.now]);
  const t = app.now;
  if (!t) return <Empty icon={<Play size={28} />} title="Nothing playing" hint="Pick a track with a play button to start listening." action={<button className="btn btn-primary" onClick={() => app.tab("search")}>Find music</button>} />;
  return (
    <div className="fade-in flex flex-col items-center pt-4">
      <Cover src={t.artworkUrl} size={260} title={t.title} />
      <h1 className="mt-6 text-center text-2xl font-extrabold">{t.title}</h1>
      <p style={{ color: "var(--hint)" }}>{t.artist}</p>
      <div className="mt-6 w-full">
        <input type="range" aria-label="Seek" min={0} max={dur || 1} step={1} value={Math.min(pos, dur || 1)} onChange={(e) => a && (a.currentTime = Number(e.target.value))} className="w-full" />
        <div className="flex justify-between text-xs" style={{ color: "var(--hint)" }}>
          <span>{fmtDuration(pos)}</span>
          <span>{fmtDuration(dur || t.durationSec)}</span>
        </div>
      </div>
      <div className="mt-4 flex items-center gap-6">
        <button aria-label="Back 15 seconds" className="p-3" onClick={() => a && (a.currentTime = Math.max(0, a.currentTime - 15))}>
          <RotateCcw size={26} />
        </button>
        <button aria-label={app.playing ? "Pause" : "Play"} className="grad grid h-16 w-16 place-items-center rounded-full text-white" onClick={app.togglePlay}>
          {app.playing ? <Pause size={28} fill="currentColor" /> : <Play size={28} fill="currentColor" />}
        </button>
        <button aria-label="Forward 15 seconds" className="p-3" onClick={() => a && (a.currentTime = Math.min(a.duration || 1e9, a.currentTime + 15))}>
          <RotateCw size={26} />
        </button>
      </div>
      <button className="btn btn-ghost mt-6" onClick={() => app.push("track", { id: t.id })}>
        Track details
      </button>
    </div>
  );
}

/* ------------------------------------------------------ Download center */

function JobCard({ j }: { j: Job }) {
  const app = useApp();
  const active = j.status === "queued" || j.status === "processing";
  return (
    <div className="card p-3">
      <div className="flex items-center gap-3">
        <Cover src={j.track.artworkUrl} size={48} title={j.track.title} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{j.track.title}</p>
          <p className="truncate text-sm" style={{ color: "var(--hint)" }}>
            {j.track.artist}
          </p>
        </div>
        {j.status === "done" && <Badge tone="ok"><Check size={11} /> Done</Badge>}
        {j.status === "failed" && <Badge tone="warn">Failed</Badge>}
        {j.status === "cancelled" && <Badge>Cancelled</Badge>}
      </div>
      {active && (
        <div className="mt-3">
          <div className="mb-1.5 flex justify-between text-xs" style={{ color: "var(--hint)" }}>
            <span>{stageLabel(j.stage, j.status)}</span>
            <span>{j.progress}%</span>
          </div>
          <ProgressBar value={j.progress} indeterminate={j.status === "queued"} />
          <button className="btn btn-ghost mt-3 w-full !py-2" onClick={() => app.cancelJob(j.id)}>
            <X size={15} /> Cancel
          </button>
        </div>
      )}
      {j.status === "failed" && j.error && <p className="mt-2 text-sm" style={{ color: "var(--bad)" }}>{j.error}</p>}
      {j.status === "done" && (
        <div className="mt-3 flex gap-2">
          {j.fileUrl && (
            <a className="btn btn-primary flex-1 !py-2" href={j.fileUrl} download>
              <Download size={16} /> Save · {fmtBytes(j.bytes)}
            </a>
          )}
          {app.me.canReceiveInTelegram && (
            <button
              className="btn btn-ghost !py-2"
              aria-label="Send to Telegram chat"
              onClick={async () => {
                try {
                  await api(`downloads/${j.id}/send`, { method: "POST", body: {} });
                  app.toast("Sent to your chat", "ok");
                } catch (e) {
                  app.toast(e instanceof Error ? e.message : "Failed", "error");
                }
              }}
            >
              <Send size={16} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function DownloadsScreen() {
  const app = useApp();
  const active = app.jobs.filter((j) => j.status === "queued" || j.status === "processing");
  const recent = app.jobs.filter((j) => j.status === "done").slice(0, 10);
  return (
    <div>
      <Header title="Download Center" sub="Live status of your downloads" />
      {active.length === 0 && recent.length === 0 ? (
        <Empty icon={<Download size={28} />} title="No downloads yet" hint="Open a track and tap Download. Progress appears here." action={<button className="btn btn-primary" onClick={() => app.tab("search")}>Search music</button>} />
      ) : (
        <div className="space-y-3">
          {active.map((j) => <JobCard key={j.id} j={j} />)}
          {recent.map((j) => <JobCard key={j.id} j={j} />)}
        </div>
      )}
      <button className="btn btn-ghost mt-4 w-full" onClick={() => app.push("history")}>
        <Clock size={16} /> Full history
      </button>
    </div>
  );
}

export function HistoryScreen() {
  const app = useApp();
  const { data, loading, error, reload } = useFetch<{ items: Job[] }>("downloads", [app.jobs.length]);
  return (
    <div>
      <Header title="History" />
      {loading ? <SkeletonRows /> : error ? <ErrorState message={error} onRetry={reload} /> : !data?.items.length ? <Empty icon={<Clock size={28} />} title="No history yet" hint="Your downloads will be listed here." /> : <div className="space-y-3">{data.items.map((j) => <JobCard key={j.id} j={j} />)}</div>}
    </div>
  );
}

export function LibraryScreen() {
  const { data, loading, error, reload } = useFetch<{ items: Track[] }>("library");
  const app = useApp();
  return (
    <div>
      <Header title="My Library" sub="Everything you have downloaded" />
      <TrackList items={data?.items} loading={loading} error={error} reload={reload} empty={<Empty title="Your library is empty" hint="Downloaded tracks appear here." action={<button className="btn btn-primary" onClick={() => app.tab("search")}>Find music</button>} />} />
    </div>
  );
}

export function FavoritesScreen() {
  const { data, loading, error, reload } = useFetch<{ items: Track[] }>("favorites");
  return (
    <div>
      <Header title="Favorites" />
      <TrackList items={data?.items} loading={loading} error={error} reload={reload} empty={<Empty icon={<Heart size={28} />} title="No favorites yet" hint="Tap Favorite on any track to keep it here." />} />
    </div>
  );
}

/* -------------------------------------------------------------- Settings */

export function SettingsScreen() {
  const app = useApp();
  const opts = [
    { v: "original", label: "Original (best available)", max: 0 },
    { v: "320", label: "MP3 320 kbps", max: 320 },
    { v: "192", label: "MP3 192 kbps", max: 192 },
    { v: "128", label: "MP3 128 kbps", max: 128 },
  ];
  const save = async (body: Record<string, unknown>) => {
    try {
      await api("me", { method: "PATCH", body });
      await app.refreshMe();
      app.toast("Saved", "ok");
    } catch (e) {
      app.toast(e instanceof Error ? e.message : "Could not save", "error");
      if (e instanceof ApiFail && e.code === "premium_required") app.push("premium");
    }
  };
  return (
    <div>
      <Header title="Audio Settings" sub="Applied to all new downloads" />
      <div className="card divide-y" style={{ borderColor: "var(--line)" }} role="radiogroup" aria-label="Default quality">
        {opts.map((o) => (
          <button key={o.v} role="radio" aria-checked={app.me.quality === o.v} className="flex w-full items-center justify-between px-4 py-3.5 text-left" onClick={() => save({ quality: o.v })}>
            <span>{o.label}</span>
            {app.me.quality === o.v ? <Check size={18} color="#7c5cff" /> : app.me.plan === "free" && o.v === "320" ? <Badge tone="premium"><Lock size={10} /> Premium</Badge> : null}
          </button>
        ))}
      </div>
      <p className="mt-3 text-xs" style={{ color: "var(--hint)" }}>
        Conversion only goes down, never up: if a track’s source is lower quality than your choice you receive the original file. {app.config.ffmpeg ? "" : "This server has no ffmpeg, so all downloads are delivered in their original format."}
      </p>
      <label className="card mt-4 flex items-center justify-between px-4 py-3.5">
        <span>
          <span className="block font-semibold">Donor recognition</span>
          <span className="text-xs" style={{ color: "var(--hint)" }}>Show my name on the donor wall</span>
        </span>
        <input type="checkbox" className="h-5 w-5" checked={app.me.showDonor} onChange={(e) => save({ showDonor: e.target.checked })} />
      </label>
    </div>
  );
}

/* --------------------------------------------------------------- Premium */

export function PremiumScreen() {
  const app = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const pay = async (key: string, body: Record<string, unknown>) => {
    setBusy(key);
    try {
      const { link } = await api<{ link: string }>("invoice", { body });
      const status = await app.openInvoice(link);
      if (status === "paid") {
        app.toast("Payment received! Activating…", "ok");
        app.haptic("success");
        // Activation happens server-side after Telegram confirms; poll briefly.
        for (let i = 0; i < 8; i++) {
          await new Promise((r) => setTimeout(r, 1500));
          await app.refreshMe();
        }
      } else if (status === "cancelled") app.toast("Payment cancelled", "info");
      else if (status === "failed") app.toast("Payment failed", "error");
    } catch (e) {
      app.toast(e instanceof Error ? e.message : "Could not start payment", "error");
    } finally {
      setBusy(null);
    }
  };
  const canPay = app.inTelegram && !app.me.isGuest;
  return (
    <div>
      <Header title="Premium" sub="Higher limits, original quality, priority processing" />
      {app.me.plan !== "free" && app.me.premiumUntil && (
        <div className="grad mb-4 rounded-2xl p-4 text-white">
          <p className="flex items-center gap-2 font-bold"><Gem size={18} /> Premium active</p>
          <p className="text-sm opacity-90">Until {new Date(app.me.premiumUntil).toLocaleDateString()}</p>
        </div>
      )}
      <div className="space-y-3">
        {app.config.plans.map((p) => {
          const current = app.me.plan === p.key || (p.key === "free" && app.me.plan === "free");
          return (
            <div key={p.key} className="card p-4" style={p.priceStars > 0 ? { borderColor: "#7c5cff" } : undefined}>
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-lg font-bold">{p.priceStars > 0 && <Sparkles size={16} color="#7c5cff" />} {p.name}</h3>
                {current && <Badge tone="ok">Current</Badge>}
              </div>
              <p className="text-sm" style={{ color: "var(--hint)" }}>{p.description}</p>
              <ul className="mt-3 space-y-1.5 text-sm">
                {p.features.map((f) => <li key={f} className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0" color="#a3e635" />{f}</li>)}
              </ul>
              {p.priceStars > 0 && (
                <button className="btn btn-primary mt-4 w-full" disabled={!canPay || busy !== null} onClick={() => pay(p.key, { kind: "premium", plan: p.key })}>
                  {busy === p.key ? <Spinner /> : <Star size={16} fill="currentColor" />} {current ? "Extend" : "Get"} — {p.priceStars} Stars / {p.durationDays} days
                </button>
              )}
            </div>
          );
        })}
      </div>
      {!canPay && <p className="mt-3 text-xs" style={{ color: "var(--hint)" }}>Payments with Telegram Stars are available when you open this app inside Telegram.</p>}

      <Section title=" Donate">
        {!app.config.donation.enabled ? (
          <p className="text-sm" style={{ color: "var(--hint)" }}>Donations are currently disabled.</p>
        ) : (
          <>
            <p className="mb-3 text-sm" style={{ color: "var(--hint)" }}>Keep the servers running. Pay with Telegram Stars.</p>
            <div className="grid grid-cols-3 gap-2">
              {app.config.donation.amounts.map((a) => (
                <button key={a} className="chip !rounded-2xl !py-3 text-center font-semibold" disabled={!canPay || busy !== null} onClick={() => pay(`d${a}`, { kind: "donation", amount: a })}>
                  {busy === `d${a}` ? <Spinner /> : `Stars ${a}`}
                </button>
              ))}
            </div>
          </>
        )}
      </Section>
    </div>
  );
}

/* --------------------------------------------------- Profile / Support / About */

export function ProfileScreen() {
  const app = useApp();
  const rows: { icon: ReactNode; label: string; to: Parameters<typeof app.push>[0] }[] = [
    { icon: <Heart size={18} />, label: "Favorites", to: "favorites" },
    { icon: <Clock size={18} />, label: "Download history", to: "history" },
    { icon: <Download size={18} />, label: "Download center", to: "downloads" },
    { icon: <Settings size={18} />, label: "Audio settings", to: "settings" },
    { icon: <LifeBuoy size={18} />, label: "Support", to: "support" },
    { icon: <Info size={18} />, label: "About", to: "about" },
  ];
  return (
    <div>
      <div className="flex flex-col items-center pt-4">
        <div className="grad grid h-24 w-24 place-items-center rounded-full text-4xl font-bold text-white">{app.me.name.slice(0, 1).toUpperCase()}</div>
        <h1 className="mt-3 text-2xl font-extrabold">{app.me.name} {app.me.plan !== "free" && ""}</h1>
        <p className="text-sm" style={{ color: "var(--hint)" }}>{app.me.username ? `@${app.me.username}` : app.me.isGuest ? "Guest session" : ""}</p>
        <div className="mt-2 flex gap-2"><Badge tone={app.me.plan === "free" ? "neutral" : "premium"}>{app.me.planName}</Badge>{app.me.status !== "active" && <Badge tone="warn">Restricted</Badge>}</div>
      </div>
      <div className="card mt-5 p-4">
        <div className="flex justify-between text-sm"><span className="font-semibold">Daily usage</span><span style={{ color: "var(--hint)" }}>{app.me.usedToday} / {formatDailyLimit(app.me.dailyLimit)}</span></div>
        <div className="mt-2"><ProgressBar value={app.me.dailyLimit ? (app.me.usedToday / app.me.dailyLimit) * 100 : 0} /></div>
      </div>
      <div className="card mt-4 divide-y" style={{ borderColor: "var(--line)" }}>
        {rows.map((r) => (
          <button key={r.label} className="flex w-full items-center gap-3 px-4 py-3.5 text-left" onClick={() => app.push(r.to)}>{r.icon}<span className="flex-1">{r.label}</span><span style={{ color: "var(--hint)" }}>›</span></button>
        ))}
      </div>
    </div>
  );
}

export function SupportScreen() {
  const app = useApp();
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const b = app.config.brand;
  const link = b.supportUsername ? `https://t.me/${b.supportUsername}` : b.supportUrl;
  return (
    <div>
      <Header title="Support" sub={stripHtml(app.config.texts.support)} />
      {link && <button className="btn btn-primary w-full" onClick={() => app.openLink(link)}><LifeBuoy size={18} /> Contact support</button>}
      <div className="card mt-4 p-4">
        <label htmlFor="msg" className="mb-2 block text-sm font-semibold">Send us a message</label>
        <textarea id="msg" rows={4} maxLength={1000} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Describe your issue…" className="w-full rounded-xl p-3 text-sm outline-none" style={{ background: "var(--card2)", color: "var(--fg)" }} />
        <button
          className="btn btn-ghost mt-3 w-full"
          disabled={busy || msg.trim().length < 5}
          onClick={async () => {
            setBusy(true);
            try {
              await api("support", { body: { message: msg } });
              setMsg("");
              app.toast("Message sent. Thank you!", "ok");
            } catch (e) {
              app.toast(e instanceof Error ? e.message : "Could not send", "error");
            }
            setBusy(false);
          }}
        >
          {busy ? <Spinner /> : <Send size={16} />} Send
        </button>
      </div>
    </div>
  );
}

export function AboutScreen() {
  const app = useApp();
  const [open, setOpen] = useState<"privacy" | "terms" | null>(null);
  const b = app.config.brand;
  return (
    <div>
      <div className="flex flex-col items-center pt-4 text-center">
        <div className="grad grid h-20 w-20 place-items-center rounded-3xl text-white"><Shield size={36} /></div>
        <h1 className="mt-3 text-2xl font-extrabold">{b.name}</h1>
        <p className="text-sm" style={{ color: "var(--hint)" }}>{b.tagline}</p>
      </div>
      <p className="card mt-5 whitespace-pre-line p-4 text-sm">{stripHtml(app.config.texts.about).replace(b.name, b.name)}</p>
      <div className="mt-3 flex gap-2">
        <button className="btn btn-ghost flex-1" onClick={() => setOpen(open === "privacy" ? null : "privacy")}>Privacy</button>
        <button className="btn btn-ghost flex-1" onClick={() => setOpen(open === "terms" ? null : "terms")}>Terms</button>
      </div>
      {open && <p className="card fade-in mt-3 whitespace-pre-line p-4 text-sm">{stripHtml(app.config.texts[open])}</p>}
    </div>
  );
}

void useRef;
