"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./admin.css";
import { Icon, ToastViewport, guardActive, notify, SkeletonCard, Btn } from "./lib/ui";
import { adm, can, type AuthSession, type Me } from "./lib/api";
import HomeView from "./views/HomeView";
import UsersView from "./views/UsersView";
import ContentView from "./views/ContentView";
import ArchiveView from "./views/ArchiveView";
import MoreView from "./views/MoreView";
import BroadcastView from "./views/BroadcastView";
import PlansView from "./views/PlansView";
import PaymentsView from "./views/PaymentsView";
import WorkersView from "./views/WorkersView";
import LogsView from "./views/LogsView";
import ConfigView from "./views/ConfigView";
import AdminsView from "./views/AdminsView";
import SettingsView from "./views/SettingsView";

/* ------------------------------------------------------------ router */

const ROUTES = new Set(["home", "users", "content", "updates", "more", "broadcast", "plans", "payments", "workers", "logs", "config", "admins", "settings"]);
const MAIN_TABS = new Set(["home", "users", "content", "updates", "more"]);
const TAB_FOR_VIEW: Record<string, string> = { broadcast: "content", plans: "more", payments: "more", workers: "more", logs: "more", config: "more", admins: "more", settings: "more" };

const ICONS: Record<string, string> = {
  home: "home", users: "users", content: "content", updates: "updates", more: "more", broadcast: "broadcast",
  plans: "plans", payments: "payments", workers: "workers", logs: "logs", config: "flags", admins: "admins", settings: "settings",
};

const SIDEBAR: { label: string; items: { path: string; title: string; icon: string }[] }[] = [
  {
    label: "Overview",
    items: [
      { path: "home", title: "Home", icon: "home" },
      { path: "users", title: "Users", icon: "users" },
      { path: "updates", title: "Updates", icon: "updates" },
    ],
  },
  {
    label: "Money",
    items: [
      { path: "plans", title: "Premium plans", icon: "plans" },
      { path: "payments", title: "Payments", icon: "payments" },
    ],
  },
  {
    label: "Content",
    items: [
      { path: "broadcast", title: "Broadcast", icon: "broadcast" },
      { path: "content/texts", title: "Bot texts", icon: "texts" },
      { path: "content/buttons", title: "Buttons and menus", icon: "more" },
      { path: "content/emoji", title: "Emoji pack", icon: "emoji" },
      { path: "content/quality", title: "Audio quality", icon: "quality" },
    ],
  },
  {
    label: "System",
    items: [
      { path: "config", title: "Remote config", icon: "flags" },
      { path: "workers", title: "Workers", icon: "workers" },
      { path: "logs", title: "Logs", icon: "logs" },
      { path: "admins", title: "Admins and roles", icon: "admins" },
      { path: "settings", title: "Settings", icon: "settings" },
    ],
  },
];

const MOBILE_TABS = [
  { id: "home", label: "Home", icon: "home" },
  { id: "users", label: "Users", icon: "users" },
  { id: "content", label: "Content", icon: "content" },
  { id: "updates", label: "Updates", icon: "updates" },
  { id: "more", label: "More", icon: "more" },
];

function hashFromLocation(): string {
  return typeof window === "undefined" ? "#/home" : (window.location.hash || "#/home");
}

function parseHash(hash: string) {
  const trimmed = hash.replace(/^#\/?/, "");
  const [pathPart, queryPart] = trimmed.split("?");
  const parts = pathPart.split("/").filter(Boolean);
  const view = parts[0] && ROUTES.has(parts[0]) ? parts[0] : "home";
  return { view, sub: parts[1], query: new URLSearchParams(queryPart ?? "") };
}

function currentBase(hash: string): string {
  const trimmed = hash.replace(/^#\/?/, "");
  return trimmed.split("?")[0].replace(/\/$/, "");
}

/* ------------------------------------------------------------- shell */

type SessionState =
  | { status: "loading" }
  | ({ status: "authed" } & AuthSession)
  | { status: "anon"; needsSetup: boolean };

export default function AdminApp() {
  const [session, setSession] = useState<SessionState>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [leavePrompt, setLeavePrompt] = useState<string | null>(null);
  const [banner, setBanner] = useState(() => (typeof navigator === "undefined" ? false : !navigator.onLine));
  const [splash, setSplash] = useState(false);
  const [hash, setHash] = useState("#/home");
  const hashRef = useRef<string>("#/home");
  const lastViewRef = useRef<string>("");

  // skeleton/splash timers (reference: 1150ms; skippable by tapping)
  useEffect(() => {
    const t0 = setTimeout(() => setSplash(true), 0);
    const t = setTimeout(() => setSplash(false), 1150);
    return () => { clearTimeout(t0); clearTimeout(t); };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const r = await adm<AuthSession>("auth/me");
      if (r.admin) setSession({ status: "authed", ...r });
      else setSession({ status: "anon", needsSetup: !!r.needsSetup });
    } catch {
      setSession({ status: "anon", needsSetup: false });
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(t);
  }, [refresh]);

  // offline banner
  useEffect(() => {
    const onOnline = () => setBanner(false);
    const onOffline = () => setBanner(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => { window.removeEventListener("online", onOnline); window.removeEventListener("offline", onOffline); };
  }, []);

  // navigation bookkeeping: guard + route re-render + scroll to top
  useEffect(() => {
    const onHash = () => {
      const next = hashFromLocation();
      const cur = hashRef.current;
      if (guardActive() && next !== cur) {
        window.history.replaceState(null, "", cur);
        setLeavePrompt(next);
        return;
      }
      const viewNow = parseHash(next).view;
      const viewPrev = parseHash(cur).view;
      if (viewNow !== viewPrev && viewPrev !== "") window.scrollTo(0, 0);
      hashRef.current = next;
      setHash(next);
    };
    hashRef.current = hashFromLocation();
    window.addEventListener("hashchange", onHash);
    queueMicrotask(onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // beforeunload → let the guard ask
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => { if (guardActive()) e.preventDefault(); };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, []);

  // scroll to top when the view actually changes (first mount too)
  const hashNow = hash;
  const { view, sub, query } = parseHash(hashNow);
  const viewPath = view === "content" && sub ? `content/${sub}` : view;
  useEffect(() => {
    if (lastViewRef.current !== viewPath) {
      lastViewRef.current = viewPath;
      window.scrollTo(0, 0);
    }
  }, [viewPath]);

  const me: Me | null = session.status === "authed" ? session.admin : null;
  const activeTab = TAB_FOR_VIEW[view] ?? (MAIN_TABS.has(view) ? view : "more");

  if (session.status === "loading") {
    return (
      <div className="adm">
        <div className="splash" aria-hidden="true">Melodia<span>.</span></div>
        <main><SkeletonCard height={92} /><SkeletonCard height={92} /><SkeletonCard height={92} /></main>
      </div>
    );
  }

  if (session.status === "anon") {
    return (
      <div className="adm">
        <main style={{ maxWidth: 420, paddingTop: "18vh", paddingInline: 16 }}>
          <LoginCard needsSetup={session.needsSetup} onDone={refresh} />
        </main>
        <ToastViewport />
      </div>
    );
  }

  return (
    <div className="adm">
      {splash ? <button className="splash" type="button" aria-label="Skip intro" onClick={() => setSplash(false)}>Melodia<span>.</span></button> : null}
      {banner ? <div className="banner" role="alert">You are offline. Changes cannot be saved.</div> : null}
      <div className="shell">
        <aside className="side" aria-label="Modules">
          <div className="brand">Melodia<span className="lime">.</span></div>
          {SIDEBAR.map((group) => (
            <div key={group.label} className="side-group">
              <div className="label">{group.label}</div>
              {group.items.map((item) => {
                const current = currentBase(hashNow) === item.path;
                return (
                  <a key={item.path} href={`#/${item.path}`} data-path={item.path} aria-current={current ? "page" : undefined} title={item.title}>
                    <Icon name={item.icon} />
                    <span>{item.title}</span>
                  </a>
                );
              })}
            </div>
          ))}
        </aside>
        <div>
          <header className="top">
            <form onSubmit={(e) => { e.preventDefault(); const q = (new FormData(e.currentTarget).get("q")?.toString() ?? "").trim(); window.location.hash = `#/users${q ? `?q=${encodeURIComponent(q)}` : ""}`; }}>
              <input type="search" name="q" placeholder="Search users…" aria-label="Search users" defaultValue={query.get("q") ?? ""} />
            </form>
            <a className="btn icon account" href="#/logs" aria-label="Alerts" title="Alerts"><Icon name="bell" /></a>
            <a className="btn account" href="#/admins" title={`Signed in as ${me!.username}`}>{me!.username} · {me!.role}</a>
          </header>
          <main>
            <ViewDispatch view={view} sub={sub} query={query} me={me!} reloadKey={`${viewPath}/${reloadKey}`} onReload={() => setReloadKey((n) => n + 1)} />
          </main>
        </div>
      </div>
      <nav className="tabs" aria-label="Main">
        {MOBILE_TABS.map((t) => (
          <a key={t.id} href={`#/${t.id}`} data-tab={t.id} aria-current={t.id === activeTab ? "page" : undefined}>
            <Icon name={t.icon} />
            {t.label}
          </a>
        ))}
      </nav>
      <ToastViewport />
      {leavePrompt ? (
        <dialog open>
          <form method="dialog" onSubmit={(e) => e.preventDefault()}>
            <h2 style={{ fontSize: 18 }}>Leave without saving?</h2>
            <p className="muted">Your unsaved changes will be lost.</p>
            <div className="grid2">
              <button type="button" className="btn" onClick={() => setLeavePrompt(null)}>Stay</button>
              <button type="button" className="btn warn" onClick={() => { const target = leavePrompt; setLeavePrompt(null); window.location.hash = target; }}>Leave</button>
            </div>
          </form>
        </dialog>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------- login */

function LoginCard({ needsSetup, onDone }: { needsSetup: boolean; onDone: () => void }) {
  const [mode, setMode] = useState<"login" | "setup">(needsSetup ? "setup" : "login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (mode === "setup") {
        await adm("auth/setup", { method: "POST", body: { username, password } });
      } else {
        await adm("auth/login", { method: "POST", body: { username, password } });
      }
      onDone();
    } catch (err: any) {
      setError(err?.message ?? "Sign in failed");
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <h1>{mode === "setup" ? "Set up your admin" : "Sign in"}</h1>
      <div className="label">{mode === "setup" ? "First run — create the superadmin" : "Melodia · Admin"}</div>
      {error && <div className="errors" role="alert">{error}</div>}
      <label className="field"><span className="label">Username</span>
        <input type="text" autoComplete="username" required value={username} onChange={(e) => setUsername(e.target.value)} autoFocus />
      </label>
      <label className="field"><span className="label">Password</span>
        <input type="password" autoComplete={mode === "setup" ? "new-password" : "current-password"} required minLength={mode === "setup" ? 10 : 1} value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      {mode === "login" && needsSetup && <button type="button" className="chip" onClick={() => setMode("setup")}>Use the setup page instead</button>}
      <Btn type="submit" tone="primary">{busy ? "…" : mode === "setup" ? "Create account" : "Sign in"}</Btn>
    </form>
  );
}

/* ---------------------------------------------------------- view dispatch */

function ViewDispatch({ view, sub, query, me, reloadKey, onReload }: {
  view: string;
  sub?: string;
  query: URLSearchParams;
  me: Me;
  reloadKey: string;
  onReload: () => void;
}) {
  const canFn = useMemo(() => (perm: string) => can(me.role, perm), [me.role]);
  switch (view) {
    case "home": return <HomeView me={me} can={canFn} reload={onReload} key={reloadKey} />;
    case "users": return <UsersView me={me} can={canFn} query={query} sub={sub} reload={onReload} key={reloadKey} />;
    case "content": return <ContentView me={me} can={canFn} sub={sub} query={query} reload={onReload} key={reloadKey} />;
    case "updates": return <ArchiveView me={me} can={canFn} reload={onReload} key={reloadKey} />;
    case "more": return <MoreView me={me} can={canFn} key={reloadKey} />;
    case "broadcast": return <BroadcastView me={me} can={canFn} reload={onReload} key={reloadKey} />;
    case "plans": return <PlansView me={me} can={canFn} reload={onReload} key={reloadKey} />;
    case "payments": return <PaymentsView me={me} can={canFn} sub={sub} reload={onReload} key={reloadKey} />;
    case "workers": return <WorkersView me={me} can={canFn} reload={onReload} key={reloadKey} />;
    case "logs": return <LogsView me={me} sub={sub} key={reloadKey} />;
    case "config": return <ConfigView me={me} can={canFn} reload={onReload} key={reloadKey} />;
    case "admins": return <AdminsView me={me} can={canFn} reload={onReload} key={reloadKey} />;
    case "settings": return <SettingsView me={me} can={canFn} reload={onReload} key={reloadKey} />;
    default: return <HomeView me={me} can={canFn} reload={onReload} key={reloadKey} />;
  }
}
