"use client";

import { useState } from "react";
import { adm, useLoad, cx, Card, Loading, ErrorBox, Btn, inputCls, Field, notify } from "../lib";

export function PreferencesTab() {
  const { data: settings, error, loading, reload } = useLoad<any>("settings");
  if (loading) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!settings) return null;
  return (
    <div className="flex flex-col gap-4">
      <Group group="bot.branding" title="Branding" blurb="Brand name, tagline, support channel and accent color." settings={settings} save={reload}>
        {(v: any, save: (v: any) => void) => (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Brand name"><input className={inputCls} value={v.name ?? ""} onChange={(e) => save({ ...v, name: e.target.value })} /></Field>
            <Field label="Tagline"><input className={inputCls} value={v.tagline ?? ""} onChange={(e) => save({ ...v, tagline: e.target.value })} /></Field>
            <Field label="Support @username"><input className={inputCls} value={v.supportUsername ?? ""} onChange={(e) => save({ ...v, supportUsername: e.target.value })} /></Field>
            <Field label="Support URL"><input className={inputCls} value={v.supportUrl ?? ""} onChange={(e) => save({ ...v, supportUrl: e.target.value })} /></Field>
            <Field label="Accent color"><input className={cx(inputCls, "h-10 p-0.5")} type="color" value={v.accent ?? "#b8d65b"} onChange={(e) => save({ ...v, accent: e.target.value })} /></Field>
          </div>
        )}
      </Group>

      <Group group="bot.notifications" title="Notifications" blurb="Bot notifications sent to users." settings={settings} save={reload}>
        {(v: any, save: (v: any) => void) => (
          <div className="flex flex-col gap-3">
            <button type="button" role="switch" aria-checked={!!v.welcomeOnStart} onClick={() => save({ ...v, welcomeOnStart: !v.welcomeOnStart })} className="tgl" data-on={!!v.welcomeOnStart}>
              <span className="tgl-thumb" />
            </button>
            <p className="-mt-2 text-sm">Welcome message on start</p>
            <button type="button" role="switch" aria-checked={!!v.premiumExpiryReminder} onClick={() => save({ ...v, premiumExpiryReminder: !v.premiumExpiryReminder })} className="tgl" data-on={!!v.premiumExpiryReminder}>
              <span className="tgl-thumb" />
            </button>
            <p className="-mt-2 text-sm">Premium expiry reminder</p>
          </div>
        )}
      </Group>

      <Group group="bot.donation" title="Donations" blurb="Stars donation flow: amounts and thank-you text." settings={settings} save={reload}>
        {(v: any, save: (v: any) => void) => (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg2 p-3.5">
              <div>
                <p className="text-sm font-medium">Donations enabled</p>
                <p className="text-xs text-mute">Allow users to send Stars donations via the donation button.</p>
              </div>
              <button type="button" role="switch" aria-checked={!!v.enabled} onClick={() => save({ ...v, enabled: !v.enabled })} className="tgl" data-on={!!v.enabled}>
                <span className="tgl-thumb" />
              </button>
            </div>
            <Field label="Donation amounts (comma-separated Stars)">
              <input className={inputCls} value={(v.amounts ?? []).join(", ")} onChange={(e) => save({ ...v, amounts: e.target.value.split(",").map((s) => parseInt(s.trim(), 10)).filter((n) => Number.isFinite(n) && n > 0) })} />
            </Field>
            <Field label="Thank-you text">
              <input className={inputCls} value={v.thankYou ?? ""} onChange={(e) => save({ ...v, thankYou: e.target.value })} />
            </Field>
          </div>
        )}
      </Group>

      <Group group="app.features" title="App features" blurb="Global platform toggles." settings={settings} save={reload}>
        {(v: any, save: (v: any) => void) => (
          <div className="flex flex-col gap-3">
            <ToggleLine label="Web guest access" hint="Allow guest browsing without Telegram" on={!!v.allowWebGuest} onChange={(on) => save({ ...v, allowWebGuest: on })} />
            <ToggleLine label="Maintenance mode" hint="Blocks new downloads and fresh searches" on={!!v.maintenance} onChange={(on) => save({ ...v, maintenance: on })} />
            <ToggleLine label="Downloads enabled" hint="Master switch for all downloads" on={!!v.downloadsEnabled} onChange={(on) => save({ ...v, downloadsEnabled: on })} />
            <ToggleLine label="Fallback enabled" hint="Use the archive/fallback pool when a primary source is empty" on={!!v.fallbackEnabled} onChange={(on) => save({ ...v, fallbackEnabled: on })} />
            <Field label="Search result limit">
              <input className={cx(inputCls, "max-w-[140px]")} type="number" min={3} max={50} value={v.resultLimit ?? 15} onChange={(e) => save({ ...v, resultLimit: Number(e.target.value) })} />
            </Field>
          </div>
        )}
      </Group>
    </div>
  );
}

function ToggleLine({ label, hint, on, onChange }: { label: string; hint: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg2 p-3.5 text-left">
      <div>
        <p className="text-sm font-medium">{label}</p>
        <p className="mt-0.5 text-xs text-mute">{hint}</p>
      </div>
      <span className="tgl" data-on={on}><span className="tgl-thumb" /></span>
    </button>
  );
}

function Group({ group, title, blurb, settings, save: onSaved, children }: {
  group: string; title: string; blurb?: string;
  settings: any; save: () => void; children: (value: any, onSave: (v: any) => void) => React.ReactNode;
}) {
  const [draft, setDraft] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const base = settings?.[group] ?? {};
  const value = draft ?? base;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(base);

  const save = async () => {
    setBusy(true);
    setMsg("");
    try {
      await adm(`settings/${group}`, { method: "PUT", body: draft });
      setMsg("Saved ✓");
      notify("Saved");
      setDraft(null);
      onSaved();
    } catch (e: any) {
      setMsg(e.message);
      notify(e.message, "error");
    } finally {
      setTimeout(() => setMsg(""), 4000);
      setBusy(false);
    }
  };

  return (
    <Card title={title} right={blurb && <span className="max-w-md text-right text-xs text-mute">{blurb}</span>}>
      <div className="flex flex-col gap-3">{children(value, setDraft)}</div>
      <div className="mt-4 flex items-center gap-3">
        <Btn tone="primary" disabled={busy || !dirty} onClick={save}>{busy ? "Saving…" : "Save"}</Btn>
        <Btn small onClick={() => setDraft(null)} disabled={!dirty}>Discard</Btn>
        {msg && <span className={cx("text-sm", msg.includes("✓") ? "text-lime" : "text-bad")}>{msg}</span>}
      </div>
    </Card>
  );
}
