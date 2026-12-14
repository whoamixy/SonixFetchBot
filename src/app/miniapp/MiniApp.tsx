"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Gem, Home, Library, Pause, Play, Search, User } from "lucide-react";
import { api, ApiFail, setToken, type Config, type Job, type Me, type Track } from "./api";
import { AboutScreen, DownloadsScreen, FavoritesScreen, HistoryScreen, HomeScreen, LibraryScreen, PlayerScreen, PremiumScreen, ProfileScreen, SearchScreen, SettingsScreen, SupportScreen, TrackScreen } from "./screens";
import { AppContext, Cover, ErrorState, Modal, Skeleton, Spinner, type AppApi, type ScreenName } from "./ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    Telegram?: { WebApp?: any };
  }
}

interface Toast {
  id: number;
  msg: string;
  kind: "ok" | "error" | "info";
}
interface Entry {
  name: ScreenName;
  params: Record<string, unknown>;
}

const TABS: { name: ScreenName; label: string; icon: typeof Home }[] = [
  { name: "home", label: "Home", icon: Home },
  { name: "search", label: "Search", icon: Search },
  { name: "library", label: "Library", icon: Library },
  { name: "premium", label: "Premium", icon: Gem },
  { name: "profile", label: "Profile", icon: User },
];

function loadTelegramScript(): Promise<void> {
  return new Promise((resolve) => {
    if (window.Telegram?.WebApp) return resolve();
    const s = document.createElement("script");
    s.src = "https://telegram.org/js/telegram-web-app.js";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => resolve();
    document.head.appendChild(s);
    setTimeout(resolve, 3000);
  });
}

export default function MiniApp() {
  const [boot, setBoot] = useState<{ state: "loading" | "ready" | "error"; message?: string }>({ state: "loading" });
  const [me, setMe] = useState<Me | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [stack, setStack] = useState<Entry[]>([{ name: "home", params: {} }]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [dialog, setDialog] = useState<{ title: string; message: string; confirmLabel?: string; danger?: boolean; resolve: (v: boolean) => void } | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [now, setNow] = useState<Track | null>(null);
  const [playing, setPlaying] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const tgRef = useRef<any>(null);
  const prevStatus = useRef<Map<number, string>>(new Map());
  const scroller = useRef<HTMLDivElement | null>(null);
  const [inTelegram, setInTelegram] = useState(false);

  const toast = useCallback((msg: string, kind: Toast["kind"] = "info") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3200);
  }, []);

  const haptic = useCallback((kind: "light" | "success" | "error" = "light") => {
    const h = tgRef.current?.HapticFeedback;
    if (!h) return;
    if (kind === "light") h.impactOccurred("light");
    else h.notificationOccurred(kind);
  }, []);

  const confirm: AppApi["confirm"] = useCallback((o) => new Promise<boolean>((resolve) => setDialog({ ...o, resolve })), []);

  const push = useCallback((name: ScreenName, params: Record<string, unknown> = {}) => {
    setStack((s) => [...s, { name, params }]);
    scroller.current?.scrollTo({ top: 0 });
  }, []);
  const pop = useCallback(() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)), []);
  const tab = useCallback((name: ScreenName) => {
    setStack([{ name, params: {} }]);
    scroller.current?.scrollTo({ top: 0 });
  }, []);

  /* ---------- bootstrap: Telegram SDK, auth, config ---------- */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await loadTelegramScript();
      const tg = window.Telegram?.WebApp;
      tgRef.current = tg ?? null;
      const real = !!tg?.initData;
      setInTelegram(real);
      if (tg) {
        tg.ready();
        tg.expand?.();
        tg.disableVerticalSwipes?.();
        try {
          tg.setHeaderColor?.(tg.themeParams?.bg_color ?? "#0b0b0d");
          tg.setBackgroundColor?.(tg.themeParams?.bg_color ?? "#0b0b0d");
        } catch {}
        const setVh = () => document.documentElement.style.setProperty("--vh", `${tg.viewportStableHeight || window.innerHeight}px`);
        setVh();
        tg.onEvent?.("viewportChanged", setVh);
      }
      try {
        const cfg = await api<Config>("config");
        const guestToken = localStorage.getItem("md_guest") ?? undefined;
        const auth = await api<{ token: string; user: Me; mode: string }>("auth", { body: real ? { initData: tg.initData } : { guestToken } });
        setToken(auth.token);
        if (auth.mode === "guest") localStorage.setItem("md_guest", auth.token);
        if (cancelled) return;
        setConfig(cfg);
        setMe(auth.user);
        document.documentElement.style.setProperty("--accent", cfg.brand.accent);
        const list = await api<{ items: Job[] }>("downloads").catch(() => ({ items: [] as Job[] }));
        list.items.forEach((j) => prevStatus.current.set(j.id, j.status));
        setJobs(list.items);
        const deep = Number(new URLSearchParams(location.search).get("track"));
        if (deep > 0) setStack([{ name: "home", params: {} }, { name: "track", params: { id: deep } }]);
        setBoot({ state: "ready" });
      } catch (e) {
        const msg = e instanceof ApiFail && e.code === "telegram_required" ? "Please open this app from the Telegram bot." : e instanceof Error ? e.message : "Could not start the app";
        if (!cancelled) setBoot({ state: "error", message: msg });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* ---------- native Back button ---------- */
  useEffect(() => {
    const bb = tgRef.current?.BackButton;
    if (!bb) return;
    const onBack = () => pop();
    if (stack.length > 1) {
      bb.show();
      bb.onClick(onBack);
    } else bb.hide();
    return () => bb.offClick?.(onBack);
  }, [stack.length, pop]);

  /* ---------- job polling (real progress from the backend) ---------- */
  const refreshJobs = useCallback(async () => {
    try {
      const r = await api<{ items: Job[] }>("downloads");
      for (const j of r.items) {
        const prev = prevStatus.current.get(j.id);
        if (prev && prev !== j.status) {
          if (j.status === "done") {
            toast(`Ready: ${j.track.title}`, "ok");
            haptic("success");
          } else if (j.status === "failed") {
            toast(j.error ?? "Download failed", "error");
            haptic("error");
          }
        }
        prevStatus.current.set(j.id, j.status);
      }
      setJobs(r.items);
    } catch {}
  }, [toast, haptic]);
  const hasActive = jobs.some((j) => j.status === "queued" || j.status === "processing");
  useEffect(() => {
    if (!hasActive) return;
    const t = setInterval(() => void refreshJobs(), 1500);
    return () => clearInterval(t);
  }, [hasActive, refreshJobs]);

  const refreshMe = useCallback(async () => setMe(await api<Me>("me")), []);

  const startDownload: AppApi["startDownload"] = useCallback(
    async (trackId, quality) => {
      try {
        const j = await api<Job>("downloads", { body: { trackId, quality } });
        prevStatus.current.set(j.id, j.status);
        setJobs((s) => [j, ...s.filter((x) => x.id !== j.id)]);
        toast("Added to your downloads", "ok");
        haptic("light");
        void refreshMe();
      } catch (e) {
        toast(e instanceof Error ? e.message : "Could not start download", "error");
        haptic("error");
        if (e instanceof ApiFail && e.code === "daily_limit") push("premium");
      }
    },
    [toast, haptic, push, refreshMe],
  );

  const cancelJob: AppApi["cancelJob"] = useCallback(
    async (id) => {
      if (!(await confirm({ title: "Cancel download?", message: "The download will stop and nothing will be saved.", confirmLabel: "Cancel download", danger: true }))) return;
      try {
        await api(`downloads/${id}/cancel`, { method: "POST", body: {} });
        toast("Download cancelled", "info");
      } catch (e) {
        toast(e instanceof Error ? e.message : "Could not cancel", "error");
      }
      await refreshJobs();
    },
    [confirm, toast, refreshJobs],
  );

  /* ---------- player ---------- */
  const play = useCallback(
    (t: Track) => {
      const el = audio.current;
      if (!el || !t.playUrl) return toast("No preview available for this track", "info");
      setNow(t);
      el.src = t.playUrl;
      el.play().catch(() => toast("Could not start playback", "error"));
    },
    [toast],
  );
  const togglePlay = useCallback(() => {
    const el = audio.current;
    if (!el) return;
    if (el.paused) void el.play();
    else el.pause();
  }, []);

  const openLink = useCallback((url: string) => {
    const tg = tgRef.current;
    if (tg?.openLink) tg.openLink(url);
    else window.open(url, "_blank", "noopener,noreferrer");
  }, []);

  const openInvoice = useCallback(
    (link: string) =>
      new Promise<string>((resolve, reject) => {
        const tg = tgRef.current;
        if (!tg?.openInvoice) return reject(new Error("Open this app inside Telegram to pay"));
        tg.openInvoice(link, (status: string) => resolve(status));
      }),
    [],
  );

  if (boot.state === "loading")
    return (
      <div className="ma grid min-h-screen place-items-center p-6" role="status" aria-label="Loading">
        <div className="w-full max-w-xs space-y-4 text-center">
          <div className="grad mx-auto grid h-20 w-20 place-items-center rounded-3xl text-white"><Spinner /></div>
          <Skeleton className="mx-auto h-5 w-40" />
          <Skeleton className="mx-auto h-4 w-28" />
        </div>
      </div>
    );
  if (boot.state === "error" || !me || !config)
    return (
      <div className="ma grid min-h-screen place-items-center">
        <ErrorState message={boot.message ?? "Could not start the app"} onRetry={() => location.reload()} />
      </div>
    );

  const cur = stack[stack.length - 1];
  const ctx: AppApi = { me, config, refreshMe, toast, confirm, push, pop, tab, play, now, playing, togglePlay, audio, jobs, startDownload, cancelJob, openLink, haptic, openInvoice, inTelegram };
  const activeTab = stack[0].name;
  const activeCount = jobs.filter((j) => j.status === "queued" || j.status === "processing").length;

  const screen = (() => {
    switch (cur.name) {
      case "home": return <HomeScreen />;
      case "search": return <SearchScreen />;
      case "track": return <TrackScreen key={String(cur.params.id)} id={Number(cur.params.id)} />;
      case "player": return <PlayerScreen />;
      case "downloads": return <DownloadsScreen />;
      case "history": return <HistoryScreen />;
      case "library": return <LibraryScreen />;
      case "favorites": return <FavoritesScreen />;
      case "settings": return <SettingsScreen />;
      case "premium": return <PremiumScreen />;
      case "profile": return <ProfileScreen />;
      case "support": return <SupportScreen />;
      case "about": return <AboutScreen />;
    }
  })();

  return (
    <AppContext.Provider value={ctx}>
      <div className="ma">
        <audio ref={audio} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
        {config.maintenance && <div className="px-4 py-2 text-center text-sm" style={{ background: "#f5b942", color: "#0b0b0d" }}>Maintenance in progress — some features may be unavailable.</div>}
        <div ref={scroller} className="mx-auto max-w-md px-4" style={{ paddingTop: "calc(var(--tg-content-safe-area-inset-top, 0px) + var(--tg-safe-area-inset-top, 0px) + 8px)", paddingBottom: "calc(150px + env(safe-area-inset-bottom, 0px))" }}>
          {stack.length > 1 && !tgRef.current?.BackButton?.isVisible && (
            <button className="mt-1 text-sm font-semibold" style={{ color: "var(--hint)" }} onClick={pop} aria-label="Back">‹ Back</button>
          )}
          <main key={`${cur.name}-${stack.length}`} className="screen">
            {screen}
          </main>
        </div>

        {now && cur.name !== "player" && (
          <div className="pop fixed inset-x-0 z-30 mx-auto max-w-md px-3" style={{ bottom: "calc(70px + env(safe-area-inset-bottom, 0px) + var(--tg-safe-area-inset-bottom, 0px))" }}>
            <div className="card flex items-center gap-3 p-2 pr-3 shadow-xl" style={{ background: "var(--card2)", backdropFilter: "blur(12px)" }}>
              <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => push("player")} aria-label="Open player">
                <Cover src={now.artworkUrl} size={40} title={now.title} />
                <span className="min-w-0"><span className="block truncate text-sm font-semibold">{now.title}</span><span className="block truncate text-xs" style={{ color: "var(--hint)" }}>{now.artist}</span></span>
              </button>
              <button className="grad grid h-9 w-9 place-items-center rounded-full text-white" onClick={togglePlay} aria-label={playing ? "Pause" : "Play"}>
                {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
              </button>
            </div>
          </div>
        )}

        <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 border-t" style={{ background: "color-mix(in srgb, var(--bg) 92%, transparent)", backdropFilter: "blur(16px)", borderColor: "var(--line)", paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + var(--tg-safe-area-inset-bottom, 0px))" }}>
          <ul className="mx-auto flex max-w-md justify-around">
            {TABS.map((t) => {
              const on = activeTab === t.name || (t.name === "profile" && ["downloads", "history", "favorites", "settings", "support", "about"].includes(activeTab));
              const Icon = t.icon;
              return (
                <li key={t.name}>
                  <button className="relative flex w-16 flex-col items-center gap-0.5 py-2.5 text-[11px] font-medium" aria-current={on ? "page" : undefined} style={{ color: on ? "var(--accent)" : "var(--hint)" }} onClick={() => tab(t.name)}>
                    <Icon size={22} strokeWidth={on ? 2.6 : 2} />
                    {t.label}
                    {t.name === "library" && activeCount > 0 && <span className="grad absolute right-2 top-1.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[10px] text-white">{activeCount}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex flex-col items-center gap-2 px-4" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className="pop pointer-events-auto max-w-sm rounded-2xl px-4 py-2.5 text-sm font-medium text-white shadow-xl" style={{ background: t.kind === "error" ? "#ef4444" : t.kind === "ok" ? "#a3e635" : "var(--card2)", color: t.kind === "ok" ? "#0b0b0d" : t.kind === "error" ? "#ffffff" : "var(--fg)" }}>
              {t.msg}
            </div>
          ))}
        </div>

        <Modal open={!!dialog} onClose={() => { dialog?.resolve(false); setDialog(null); }} label={dialog?.title ?? "Confirm"}>
          {dialog && (
            <>
              <h2 className="text-lg font-bold">{dialog.title}</h2>
              <p className="mt-1 text-sm" style={{ color: "var(--hint)" }}>{dialog.message}</p>
              <div className="mt-5 grid grid-cols-2 gap-2">
                <button className="btn btn-ghost" onClick={() => { dialog.resolve(false); setDialog(null); }}>Keep</button>
                <button className="btn btn-primary" style={dialog.danger ? { background: "#ef4444" } : undefined} onClick={() => { dialog.resolve(true); setDialog(null); }}>{dialog.confirmLabel ?? "Confirm"}</button>
              </div>
            </>
          )}
        </Modal>
      </div>
    </AppContext.Provider>
  );
}
