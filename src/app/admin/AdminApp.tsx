"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Bot, Download, LayoutDashboard, Library, Megaphone, Music, Plug, ScrollText, Settings, SlidersHorizontal, Users, Gem } from "lucide-react";
import { adm, Btn, Card, Field, inputCls, Loading } from "./lib";
import { Archive, Downloads, Overview, Providers, Users as UsersTab } from "./tabs-a";
import { BotConfig, Broadcast, Logs, Subscriptions, System } from "./tabs-b";

const TABS = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "users", label: "Users", icon: Users },
  { id: "archive", label: "Archive", icon: Library },
  { id: "downloads", label: "Downloads", icon: Download },
  { id: "providers", label: "Providers", icon: Plug },
  { id: "bot", label: "Bot & Branding", icon: Bot },
  { id: "subs", label: "Plans & Payments", icon: Gem },
  { id: "broadcast", label: "Broadcast", icon: Megaphone },
  { id: "logs", label: "Logs", icon: ScrollText },
  { id: "system", label: "System", icon: SlidersHorizontal },
] as const;

type TabId = (typeof TABS)[number]["id"];

const PERMS: Record<string, string[]> = {
  superadmin: ["*"],
  admin: ["read", "write", "users:write", "refund", "broadcast"],
  support: ["read", "users:write"],
};

export default function AdminApp() {
  const [admin, setAdmin] = useState<{ username: string; role: string } | null | undefined>(undefined);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [tab, setTab] = useState<TabId>("overview");
  const [menu, setMenu] = useState(false);

  const check = useCallback(async () => {
    try {
      const r = await adm("auth/me");
      setAdmin(r.admin);
      setNeedsSetup(r.needsSetup);
    } catch {
      setAdmin(null);
    }
  }, []);
  useEffect(() => {
    void check();
  }, [check]);

  useEffect(() => {
    const h = location.hash.replace("#", "") as TabId;
    if (TABS.some((t) => t.id === h)) setTab(h);
  }, []);

  if (admin === undefined) return <Shell><Loading /></Shell>;
  if (!admin) return <Shell><Login needsSetup={needsSetup} onDone={check} /></Shell>;

  const can = (perm: string) => PERMS[admin.role]?.includes("*") || PERMS[admin.role]?.includes(perm) || false;
  const go = (t: TabId) => {
    setTab(t);
    setMenu(false);
    history.replaceState(null, "", `#${t}`);
  };

  return (
    <Shell>
      <div className="flex min-h-screen">
        <aside
          className={`${menu ? "fixed inset-0 z-40 block bg-bg/95 backdrop-blur" : "hidden"} w-64 shrink-0 border-r border-line bg-bg2 p-4 lg:static lg:block`}
        >
          <div className="mb-6 flex items-center gap-2 text-lg font-extrabold">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-violet to-cta text-white">
              <Music size={18} />
            </span>
            Control Center
          </div>
          <nav aria-label="Admin sections" className="space-y-1">
            {TABS.map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => go(t.id)}
                  aria-current={tab === t.id ? "page" : undefined}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition ${
                    tab === t.id ? "bg-violet/15 font-semibold text-violet" : "text-mute hover:bg-surface2 hover:text-ink"
                  }`}
                >
                  <Icon size={18} aria-hidden />
                  {t.label}
                </button>
              );
            })}
          </nav>
          <div className="mt-8 border-t border-line pt-4 text-xs text-mute">
            Signed in as <b className="text-ink">{admin.username}</b> ({admin.role})
            <div className="mt-2">
              <Btn small onClick={async () => { await adm("auth/logout", { body: {} }); setAdmin(null); }}>Sign out</Btn>
            </div>
          </div>
        </aside>
        <div className="min-w-0 flex-1">
          <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-bg2/90 px-4 py-3 backdrop-blur lg:px-8">
            <button
              type="button"
              className="rounded-lg bg-surface2 px-3 py-1.5 text-sm text-ink lg:hidden"
              aria-label="Toggle menu"
              onClick={() => setMenu(!menu)}
            >
              Menu
            </button>
            <h1 className="text-lg font-bold">{TABS.find((t) => t.id === tab)?.label}</h1>
          </header>
          <main className="p-4 lg:p-8">
            {tab === "overview" && <Overview />}
            {tab === "users" && <UsersTab can={can} />}
            {tab === "archive" && <Archive can={can} />}
            {tab === "downloads" && <Downloads can={can} />}
            {tab === "providers" && <Providers can={can} />}
            {tab === "bot" && <BotConfig can={can} />}
            {tab === "subs" && <Subscriptions can={can} />}
            {tab === "broadcast" && <Broadcast can={can} />}
            {tab === "logs" && <Logs />}
            {tab === "system" && <System can={can} />}
          </main>
        </div>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-bg text-ink">{children}</div>;
}

function Login({ needsSetup, onDone }: { needsSetup: boolean; onDone: () => void }) {
  const [username, setU] = useState("");
  const [password, setP] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await adm(needsSetup ? "auth/setup" : "auth/login", { body: { username, password } });
      onDone();
    } catch (e: any) {
      setErr(e.message);
    }
    setBusy(false);
  };
  return (
    <div className="grid min-h-screen place-items-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm">
        <Card>
          <div className="mb-5 text-center">
            <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-violet to-cta text-white">
              <Music size={26} />
            </div>
            <h1 className="text-xl font-bold">{needsSetup ? "Create the first administrator" : "Admin sign in"}</h1>
            {needsSetup && (
              <p className="mt-1 text-xs text-amber">
                No admin exists yet. The first account becomes superadmin. Do this immediately after deploying, or set ADMIN_USERNAME / ADMIN_PASSWORD instead.
              </p>
            )}
          </div>
          <div className="space-y-3">
            <Field label="Username">
              <input className={inputCls} value={username} onChange={(e) => setU(e.target.value)} autoComplete="username" required autoFocus />
            </Field>
            <Field label="Password" hint={needsSetup ? "At least 10 characters" : undefined}>
              <input
                className={inputCls}
                type="password"
                value={password}
                onChange={(e) => setP(e.target.value)}
                autoComplete={needsSetup ? "new-password" : "current-password"}
                required
                minLength={needsSetup ? 10 : 1}
              />
            </Field>
            {err && (
              <p className="rounded-lg bg-bad/10 p-2 text-sm text-bad" role="alert">
                {err}
              </p>
            )}
            <Btn type="submit" tone="primary" disabled={busy}>
              {busy ? "Please wait" : needsSetup ? "Create account" : "Sign in"}
            </Btn>
          </div>
        </Card>
      </form>
    </div>
  );
}
