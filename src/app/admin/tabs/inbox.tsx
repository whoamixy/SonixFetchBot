"use client";

import { useState } from "react";
import { adm, useLoad, cx, Card, Loading, ErrorBox, Btn, inputCls, Field, notify } from "../lib";

const TEXT_KEYS = ["welcome", "help", "about", "privacy", "terms", "premiumIntro", "donateIntro", "supportInfo"] as const;
const BUTTON_KEYS = ["search", "popular", "recent", "library", "quality", "premium", "donate", "settings", "help", "about", "miniapp", "back", "menu"] as const;

export function InboxTab() {
  const { data: settings, error, loading, reload } = useLoad<any>("settings");

  if (loading) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!settings) return null;

  return (
    <div className="flex flex-col gap-4">
      <SettingsGroup group="bot.announcement" title="Announcement" blurb="A banner that can be enabled to broadcast an announcement in the bot header." settings={settings} onSaved={reload}>
        {(v: any, save: (v: any) => void) => (
          <>
            <button type="button" role="switch" aria-checked={!!v.enabled} onClick={() => save({ ...v, enabled: !v.enabled })} className="tgl" data-on={!!v.enabled}>
              <span className="tgl-thumb" />
            </button>
            <Field label="Announcement text">
              <textarea className={inputCls} rows={3} value={v.text ?? ""} onChange={(e) => save({ ...v, text: e.target.value })} />
            </Field>
          </>
        )}
      </SettingsGroup>

      <SettingsGroup group="bot.texts" title="Inbox text & responses" blurb="Welcome, help, about, privacy, terms, premium intro, donation intro and support info. Supports {brand}, {name}, {tagline} placeholders." settings={settings} onSaved={reload}>
        {(v: any, save: (v: any) => void) => (
          <>
            {TEXT_KEYS.map((k) => (
              <Field key={k} label={k}>
                <textarea className={cx(inputCls, "min-h-20 resize-y font-mono")} rows={2} value={v[k] ?? ""} onChange={(e) => save({ ...v, [k]: e.target.value })} />
              </Field>
            ))}
          </>
        )}
      </SettingsGroup>

      <SettingsGroup group="privacy.updatedAt" title="Privacy policy" blurb="Shown as the italic Last updated line on the /privacy screen (admin-editable)." settings={settings} onSaved={reload}>
        {(v: any, save: (v: any) => void) => (
          <Field label="Last updated (ISO date)">
            <input
              type="date"
              className={inputCls}
              value={v.value ?? ""}
              max={new Date().toISOString().slice(0, 10)}
              onChange={(e) => save({ ...v, value: e.target.value })}
            />
          </Field>
        )}
      </SettingsGroup>

      <SettingsGroup group="bot.buttons" title="Inbox buttons" blurb="Button labels used across bot inbox messages." settings={settings} onSaved={reload}>
        {(v: any, save: (v: any) => void) => (
          <div className="grid gap-2 sm:grid-cols-2">
            {BUTTON_KEYS.map((k) => (
              <Field key={k} label={k}>
                <input className={inputCls} value={v[k] ?? ""} onChange={(e) => save({ ...v, [k]: e.target.value })} />
              </Field>
            ))}
          </div>
        )}
      </SettingsGroup>

      <SettingsGroup group="bot.menu" title="Inbox menu" blurb="Bottom menu button sequence — reorder to rearrange." settings={settings} onSaved={reload}>
        {(v: any, save: (v: any) => void) => (
          <ol className="flex flex-wrap gap-2">
            {(v.items ?? []).map((item: string, i: number) => (
              <li key={`${item}-${i}`} className="flex items-center gap-1 rounded-lg border border-line bg-bg2 px-2.5 py-1.5 text-xs">
                <span className="font-mono text-mute">{i + 1}</span>
                <span>{item}</span>
                <button type="button" aria-label={`Move ${item} earlier`} disabled={i === 0} className="grid h-6 w-6 place-items-center text-mute hover:text-ink disabled:opacity-30" onClick={() => { const items = [...v.items]; [items[i - 1], items[i]] = [items[i], items[i - 1]]; save({ ...v, items }); }}>↑</button>
                <button type="button" aria-label={`Move ${item} later`} disabled={i === (v.items ?? []).length - 1} className="grid h-6 w-6 place-items-center text-mute hover:text-ink disabled:opacity-30" onClick={() => { const items = [...v.items]; [items[i], items[i + 1]] = [items[i + 1], items[i]]; save({ ...v, items }); }}>↓</button>
                <button type="button" aria-label={`Remove ${item}`} className="ml-1 grid h-6 w-6 place-items-center text-mute hover:text-bad" onClick={() => save({ ...v, items: v.items.filter((_: any, j: number) => j !== i) })}>×</button>
              </li>
            ))}
            <li className="flex items-center gap-1">
              <select aria-label="Add menu item" className={cx(inputCls, "max-w-[180px]")} value="" onChange={(e) => { const next = v.items.filter((x: string) => x !== e.target.value); save({ ...v, items: [...next, e.target.value] }); }}>
                <option value="">+ Add item…</option>
                {BUTTON_KEYS.filter((k) => !(v.items ?? []).includes(k)).map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </li>
          </ol>
        )}
      </SettingsGroup>
    </div>
  );
}

function SettingsGroup({ group, title, blurb, settings, onSaved, children }: {
  group: string;
  title: string;
  blurb?: string;
  settings: any;
  onSaved: () => void;
  children: (value: any, onSave: (v: any) => void) => React.ReactNode;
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
