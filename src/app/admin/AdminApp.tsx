"use client";

import { useCallback, useEffect, useState } from "react";
import { BarChart3, BookUser, Gauge, Inbox, KeyRound, MessagesSquare, Settings2, ShieldCheck, Users, Wrench, LogOut, RefreshCw } from "lucide-react";
import { adm, useLoad, cx, Btn, ToastViewport } from "./lib";
import { DashboardTab } from "./tabs/dashboard";
import { UsersTab } from "./tabs/users";
import { PlansTab } from "./tabs/plans";
import { SubscriptionTab } from "./tabs/subscriptions";
import { InboxTab } from "./tabs/inbox";
import { SearchTab } from "./tabs/search";
import { PreferencesTab } from "./tabs/preferences";
import { HistoryTab } from "./tabs/history";
import { FileManagementTab } from "./tabs/files";
import { HealthTab } from "./tabs/health";

type Section = "dashboard" | "users" | "plans" | "subscriptions" | "inbox" | "search" | "preferences" | "history" | "files" | "health";

const SECTIONS: { id: Section; label: string; icon: any }[] = [
  { id: "dashboard", label: "Overview", icon: Gauge },
  { id: "users", label: "Users & Free limits", icon: Users },
  { id: "plans", label: "Premium plans", icon: ShieldCheck },
  { id: "subscriptions", label: "Subscriptions", icon: KeyRound },
  { id: "inbox", label: "Message inbox", icon: Inbox },
  { id: "search", label: "Search & engine", icon: BookUser },
  { id: "preferences", label: "Bot settings", icon: Settings2 },
  { id: "history", label: "Download history", icon: MessagesSquare },
  { id: "files", label: "Archiving & files", icon: Wrench },
  { id: "health", label: "Health & logs", icon: BarChart3 },
];

type Me = { admin: { id: number; username: string; role: string } | null; needsSetup: boolean };

export default function AdminApp() {
  const [session, setSession] = useState<Me | null>(null);
  const [section, setSection] = useState<Section>(() => {
    if (typeof window === "undefined") return "dashboard";
    const id = window.location.hash.replace(/^#\//, "") as Section;
    return SECTIONS.some((s) => s.id === id) ? id : "dashboard";
  });

  // Keep the URL hash as the source of truth for the active section (back-button friendly).
  useEffect(() => {
    const onHash = () => {
      const id = window.location.hash.replace(/^#\//, "") as Section;
      if (SECTIONS.some((s) => s.id === id)) setSection(id);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const go = useCallback((id: Section) => {
    setSection(id);
    window.history.replaceState(null, "", `#/${id}`);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const r = await adm<Me>("auth/me");
      setSession(r);
    } catch {
      setSession({ admin: null, needsSetup: false });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    adm<Me>("auth/me")
      .then((r) => { if (!cancelled) setSession(r); })
      .catch(() => { if (!cancelled) setSession({ admin: null, needsSetup: false }); });
    return () => { cancelled = true; };
  }, []);

  if (session === null) return <LoadingScreen />;
  if (!session.admin) return <LoginScreen needsSetup={session.needsSetup} onDone={refresh} />;

  return (
    <div className="min-h-full bg-bg text-ink">
      {/* desktop top navigation */}
      <header className="sticky top-0 z-40 border-b border-line bg-bg/85 backdrop-blur">
        <div className="mx-auto flex max-w-[1400px] items-center gap-3 px-4 py-3 lg:px-6">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-lime text-bg">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 18V6l10-2v12" />
              <circle cx="7" cy="18" r="2.5" />
              <circle cx="17" cy="16" r="2.5" />
            </svg>
          </div>
          <div className="leading-tight">
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-mute">Melodia · Admin</p>
            <p className="text-sm font-semibold">Control room</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <AdminUserPill />
            <Btn onClick={async () => { await adm("auth/logout", { method: "POST", body: {} }); await refresh(); }} tone="ghost" small title="Sign out">
              <LogOut size={14} />
            </Btn>
          </div>
        </div>
      </header>
      <ToastViewport />

      <div className="mx-auto flex max-w-[1400px] gap-5 px-4 py-6 lg:px-6">
        {/* sidebar */}
        <aside className="sticky top-[68px] hidden h-fit w-56 shrink-0 self-start overflow-hidden rounded-2xl border border-line bg-surface lg:block">
          <nav className="scroll-y max-h-[calc(100vh-96px)] overflow-y-auto p-2">
            {SECTIONS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => go(id)}
                className={cx(
                  "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition",
                  section === id ? "bg-lime/15 font-semibold text-lime" : "text-mute hover:bg-surface2 hover:text-ink",
                )}
              >
                <Icon size={16} />
                {label}
              </button>
            ))}
          </nav>
        </aside>

        {/* mobile nav */}
        <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg/90 backdrop-blur lg:hidden" aria-label="Admin sections">
          <div className="scroll-y flex touch-pan-x items-center gap-1 overflow-x-auto px-2 py-2 no-scrollbar">
            {SECTIONS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => go(id)}
                className={cx(
                  "flex shrink-0 items-center gap-1.5 rounded-full px-3 py-2 text-xs font-medium transition",
                  section === id ? "bg-lime/15 text-lime" : "text-mute",
                )}
              >
                <Icon size={14} />
                {label}
              </button>
            ))}
          </div>
        </nav>

        <main className="min-w-0 flex-1 pb-24 lg:pb-6">
          <SectionHeader section={section} />
          {section === "dashboard" && <DashboardTab />}
          {section === "users" && <UsersTab />}
          {section === "plans" && <PlansTab />}
          {section === "subscriptions" && <SubscriptionTab />}
          {section === "inbox" && <InboxTab />}
          {section === "search" && <SearchTab />}
          {section === "preferences" && <PreferencesTab />}
          {section === "history" && <HistoryTab />}
          {section === "files" && <FileManagementTab />}
          {section === "health" && <HealthTab />}
        </main>
      </div>
    </div>
  );
}

function SectionHeader({ section }: { section: Section }) {
  const meta = SECTIONS.find((s) => s.id === section)!;
  const Icon = meta.icon;
  return (
    <div className="mb-4 flex items-center gap-3">
      <div className="grid h-10 w-10 place-items-center rounded-xl bg-lime/15 text-lime">
        <Icon size={20} />
      </div>
      <div>
        <h1 className="text-xl font-bold tracking-tight">{meta.label}</h1>
        <p className="text-xs text-mute">Direct live control — no nested menus.</p>
      </div>
    </div>
  );
}

function LoadingScreen() {
  return (
    <div className="grid min-h-screen place-items-center bg-bg text-mute">
      <div className="flex items-center gap-3"><RefreshCw className="animate-spin" size={18} /> Loading</div>
    </div>
  );
}

function LoginScreen({ needsSetup, onDone }: { needsSetup: boolean; onDone: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"login" | "setup">(needsSetup ? "setup" : "login");
  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      if (mode === "setup") {
        await adm("auth/setup", { method: "POST", body: { username, password } });
      } else {
        await adm("auth/login", { method: "POST", body: { username, password } });
      }
      onDone();
    } catch (e: any) {
      setError(e.message);
      if (e.message.toLowerCase().includes("setup already")) setMode("login");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid min-h-screen place-items-center bg-bg px-4 text-ink">
      <div className="w-full max-w-sm rounded-3xl border border-line bg-surface2 p-6 shadow-2xl">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-lime text-bg">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 18V6l10-2v12" />
            <circle cx="7" cy="18" r="2.5" />
            <circle cx="17" cy="16" r="2.5" />
          </svg>
        </div>
        <h1 className="mt-5 text-center text-xl font-bold">{mode === "setup" ? "First-run setup" : "Admin sign in"}</h1>
        <p className="mt-1 text-center text-sm text-mute">{mode === "setup" ? "Create the first superadmin" : "Restricted to authorized controllers"}</p>
        <form
          className="mt-5 flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <input className="rounded-xl border border-line bg-bg2 px-4 py-3 text-base outline-none focus:border-lime" placeholder="Username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
          <input className="rounded-xl border border-line bg-bg2 px-4 py-3 text-base outline-none focus:border-lime" placeholder="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          {error && <p className="rounded-lg bg-bad/10 px-3 py-2 text-xs text-bad">{error}</p>}
          <Btn tone="primary" disabled={busy} type="submit">{busy ? "Working…" : mode === "setup" ? "Create superadmin" : "Sign in"}</Btn>
          {needsSetup && mode === "login" && null}
        </form>
        {mode === "login" && needsSetup === false && (
          <button type="button" onClick={() => setMode("setup")} className="mt-3 text-center text-xs text-mute hover:text-ink">Need first-run setup?</button>
        )}
      </div>
    </div>
  );
}

function AdminUserPill() {
  const { data } = useLoad<any>("auth/me", 60000);
  return <span className="hidden rounded-full border border-line bg-surface px-3 py-1 text-xs text-mute sm:inline-flex">{data?.admin?.username ?? "Admin"}</span>;
}
