"use client";

import { useEffect, useRef, useState } from "react";
import { adm, type Me } from "../lib/api";
import { notify, useGuard, Head, Card, Row, Grow, Btn, Field, Switch, SkeletonCard, ErrList } from "../lib/ui";
import { parse } from "../lib/format";

/* ------------------------------------------------------------- types */

interface Branding { name: string; tagline: string; supportUsername: string; supportUrl: string; accent: string }
interface Announcement { enabled: boolean; text: string }
interface Privacy { value: string }
interface Features { allowWebGuest: boolean; maintenance: boolean; resultLimit: number; downloadsEnabled: boolean; fallbackEnabled: boolean }

const GROUPS = [
  { id: "bot.branding", label: "Bot branding", icon: "texts" },
  { id: "bot.texts", label: "Bot texts", icon: "texts" },
  { id: "privacy.updatedAt", label: "Privacy date", icon: "settings" },
  { id: "bot.announcement", label: "Announcement", icon: "bell" },
  { id: "app.features", label: "App features", icon: "flags" },
] as const;

export default function SettingsView({ me, can }: { me: Me; can: (p: string) => boolean; reload: () => void }) {
  const write = can("write");
  const [group, setGroup] = useState<typeof GROUPS[number]["id"]>("bot.branding");
  const [settings, setSettings] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const dirtyRef = useRef<Record<string, boolean>>({});
  const reportDirty = (id: string, d: boolean) => { dirtyRef.current[id] = d; };
  useGuard(() => Object.values(dirtyRef.current).some(Boolean));

  const refresh = async () => {
    try {
      const r = await adm<Record<string, unknown>>("settings");
      setSettings(r);
    } catch (e: any) { setError(e?.message ?? "Failed to refresh settings"); }
  };

  useEffect(() => {
    adm<Record<string, unknown>>("settings").then((r) => { setSettings(r); setLoading(false); }).catch((e) => { setError(e?.message ?? "Failed to load settings"); setLoading(false); });
  }, []);

  if (loading) return <div className="stack"><Head title="Settings" sub="Global bot configuration" /><Card><SkeletonCard height={120} /></Card></div>;
  if (error && !settings) return (<div className="stack"><Head title="Settings" sub="Global bot configuration" /><Card><ErrList errors={[error]} /></Card></div>);

  return (
    <div className="stack">
      <Head title="Settings" sub="Global bot configuration" />

      <div className="wrap">
        {GROUPS.map((g) => (
          <button key={g.id} type="button" className="chip" aria-pressed={group === g.id} onClick={() => setGroup(g.id)}>{g.label}</button>
        ))}
      </div>

      <div style={{ display: group === "bot.branding" ? "block" : "none" }}>
        <BrandingCard value={(settings?.["bot.branding"] ?? null) as Branding | null} setError={setError} write={write} reload={refresh} reportDirty={(d) => reportDirty("branding", d)} />
      </div>
      <div style={{ display: group === "bot.texts" ? "block" : "none" }}>
        <TextsCard value={settings?.["bot.texts"] as Record<string, string> | null} />
      </div>
      <div style={{ display: group === "privacy.updatedAt" ? "block" : "none" }}>
        <PrivacyCard value={(settings?.["privacy.updatedAt"] ?? null) as Privacy | null} write={write} setError={setError} reload={refresh} reportDirty={(d) => reportDirty("privacy", d)} />
      </div>
      <div style={{ display: group === "bot.announcement" ? "block" : "none" }}>
        <AnnouncementCard value={(settings?.["bot.announcement"] ?? null) as Announcement | null} write={write} setError={setError} reload={refresh} reportDirty={(d) => reportDirty("announcement", d)} />
      </div>
      <div style={{ display: group === "app.features" ? "block" : "none" }}>
        <FeaturesCard value={(settings?.["app.features"] ?? null) as Features | null} write={write} setError={setError} reload={refresh} reportDirty={(d) => reportDirty("features", d)} />
      </div>
    </div>
  );
}

function BrandingCard({ value, setError, write, reload, reportDirty }: { value: Branding | null; setError: (s: string) => void; write: boolean; reload: () => void; reportDirty: (d: boolean) => void }) {
  const [prevValue, setPrevValue] = useState(value);
  const [name, setName] = useState(value?.name ?? "");
  const [tagline, setTagline] = useState(value?.tagline ?? "");
  const [supportUsername, setSupportUsername] = useState(value?.supportUsername ?? "");
  const [supportUrl, setSupportUrl] = useState(value?.supportUrl ?? "");
  const [accent, setAccent] = useState(value?.accent ?? "#b8d65b");
  const [saving, setSaving] = useState(false);

  if (prevValue !== value) {
    setPrevValue(value);
    if (value) { setName(value.name); setTagline(value.tagline); setSupportUsername(value.supportUsername); setSupportUrl(value.supportUrl); setAccent(value.accent); }
  }

  const dirty = value && (name !== value.name || tagline !== value.tagline || supportUsername !== value.supportUsername || supportUrl !== value.supportUrl || accent !== value.accent);
  useEffect(() => { reportDirty(!!dirty); }, [dirty, reportDirty]);

  async function save() {
    if (!value) return;
    if (!name.trim()) { setError("Bot name cannot be empty"); return; }
    if (supportUrl.trim() && !/^https?:\/\//i.test(supportUrl.trim())) { setError("Support URL must be http(s)"); return; }
    setSaving(true);
    try {
      await adm("settings/bot.branding", { method: "PUT", body: { name: name.trim(), tagline: tagline.trim(), supportUsername: supportUsername.trim(), supportUrl: supportUrl.trim(), accent } });
      setError("");
      notify("Branding saved");
      reload();
    } catch (e: any) { notify(e?.message ?? "Save failed", true); }
    finally { setSaving(false); }
  }

  if (!value) return <Card><p className="muted">Loading branding…</p></Card>;

  return (
    <Card title="Bot branding">
      <Field label="Bot name"><input value={name} disabled={!write} onChange={(e) => setName(e.target.value)} maxLength={40} required /></Field>
      <Field label="Tagline"><input value={tagline} disabled={!write} onChange={(e) => setTagline(e.target.value)} maxLength={120} /></Field>
      <div className="grid2">
        <Field label="Support username"><input value={supportUsername} disabled={!write} onChange={(e) => setSupportUsername(e.target.value)} placeholder="@someone" maxLength={64} /></Field>
        <Field label="Support URL"><input type="url" value={supportUrl} disabled={!write} onChange={(e) => setSupportUrl(e.target.value)} placeholder="https://…" maxLength={200} /></Field>
      </div>
      <Field label="Accent colour">
        <input type="color" value={accent} disabled={!write} onChange={(e) => setAccent(e.target.value)} style={{ height: 44 }} />
      </Field>
      {write && <div className="wrap" style={{ marginTop: 10 }}><Btn tone="primary" disabled={saving || !dirty} onClick={save}>{saving ? "…" : "Save"}</Btn>{dirty && <Btn onClick={() => { setName(value.name); setTagline(value.tagline); setSupportUsername(value.supportUsername); setSupportUrl(value.supportUrl); setAccent(value.accent); }}>Reset</Btn>}</div>}
    </Card>
  );
}

function TextsCard({ value }: { value: Record<string, string> | null }) {
  if (!value) return <Card><p className="muted">Loading bot texts…</p></Card>;
  const count = Object.keys(value).length;
  return (
    <Card title="Bot texts">
      <p className="muted">The bot uses <b>{count}</b> editable text groups — welcome, help, about, privacy, terms, premium intro, donate intro, support info.</p>
      <ul className="muted">
        {Object.entries(value).map(([k, v]) => <li key={k}><code>{k}</code> · {v.length} chars</li>)}
      </ul>
      <a className="btn" href="#/content/texts">Open the text editor</a>
    </Card>
  );
}

function PrivacyCard({ value, write, setError, reload, reportDirty }: { value: Privacy | null; write: boolean; setError: (s: string) => void; reload: () => void; reportDirty: (d: boolean) => void }) {
  const [date, setDate] = useState(value?.value ?? new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);
  const [prevValue, setPrevValue] = useState(value);
  if (prevValue !== value) {
    setPrevValue(value);
    if (value) setDate(value.value);
  }
  const dirty = value && date !== value.value;
  useEffect(() => { reportDirty(!!dirty); }, [dirty, reportDirty]);

  async function save() {
    if (!value) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { setError("Use YYYY-MM-DD"); return; }
    setSaving(true);
    try {
      await adm("settings/privacy.updatedAt", { method: "PUT", body: { value: date } });
      notify("Saved");
      reload();
    } catch (e: any) { notify(e?.message ?? "Save failed", true); }
    finally { setSaving(false); }
  }

  if (!value) return <Card><p className="muted">Loading privacy settings…</p></Card>;

  return (
    <Card title="Privacy date">
      <p className="muted">The date shown on the /privacy screen.</p>
      <Field label="Last updated"><input type="date" value={date} disabled={!write} onChange={(e) => setDate(e.target.value)} /></Field>
      {write && <div className="wrap" style={{ marginTop: 10 }}><Btn tone="primary" disabled={saving || !dirty} onClick={save}>{saving ? "…" : "Save"}</Btn></div>}
    </Card>
  );
}

function AnnouncementCard({ value, write, setError, reload, reportDirty }: { value: Announcement | null; write: boolean; setError: (s: string) => void; reload: () => void; reportDirty: (d: boolean) => void }) {
  const [enabled, setEnabled] = useState(value?.enabled ?? false);
  const [text, setText] = useState(value?.text ?? "");
  const [saving, setSaving] = useState(false);
  const [prevValue, setPrevValue] = useState(value);
  if (prevValue !== value) {
    setPrevValue(value);
    if (value) { setEnabled(value.enabled); setText(value.text); }
  }

  const dirty = value && (enabled !== value.enabled || text !== value.text);
  useEffect(() => { reportDirty(!!dirty); }, [dirty, reportDirty]);
  const parsed = parse(text || "x");

  async function save() {
    if (!value) return;
    setSaving(true);
    try {
      await adm("settings/bot.announcement", { method: "PUT", body: { enabled, text } });
      notify("Saved");
      reload();
    } catch (e: any) { notify(e?.message ?? "Save failed", true); }
    finally { setSaving(false); }
  }

  if (!value) return <Card><p className="muted">Loading announcement settings…</p></Card>;

  const effective = text;
  const errs = parse(effective).errors;

  return (
    <Card title="Announcement">
      <Row>
        <Grow><div>Show on every start</div><div className="muted">Text is sent to each user when they open the bot. HTML is allowed.</div></Grow>
        <Switch checked={enabled} disabled={!write} onChange={(v) => setEnabled(v)} label="Announcement enabled" />
      </Row>
      <Field label="Announcement text">
        <textarea rows={5} value={text} disabled={!write || !enabled} onChange={(e) => setText(e.target.value)} placeholder="Sent to users on /start…" />
      </Field>
      {errs.length > 0 && enabled && <ErrList errors={errs} />}
      <p className="muted">{effective.length} / 3500 chars</p>
      {write && <div className="wrap" style={{ marginTop: 10 }}><Btn tone="primary" disabled={saving || !dirty || (enabled && errs.length > 0)} onClick={save}>{saving ? "…" : "Save"}</Btn></div>}
    </Card>
  );
}

function FeaturesCard({ value, write, setError, reload, reportDirty }: { value: Features | null; write: boolean; setError: (s: string) => void; reload: () => void; reportDirty: (d: boolean) => void }) {
  const [draft, setDraft] = useState<Partial<Features>>({});
  const [saving, setSaving] = useState(false);
  const [prevValue, setPrevValue] = useState(value);
  if (prevValue !== value) {
    setPrevValue(value);
    if (value) setDraft({ ...value });
  }

  const dirty = value && Object.keys(value).some((k) => (draft as Record<string, unknown>)[k] !== value[k as keyof Features]);
  useEffect(() => { reportDirty(!!dirty); }, [dirty, reportDirty]);

  async function save() {
    if (!value) return;
    setSaving(true);
    try {
      await adm("settings/app.features", { method: "PUT", body: draft });
      notify("Saved");
      reload();
    } catch (e: any) { notify(e?.message ?? "Save failed", true); }
    finally { setSaving(false); }
  }

  if (!value) return <Card><p className="muted">Loading app features…</p></Card>;
  const d = { ...value, ...draft };

  return (
    <Card title="App features">
      <Row><Grow><div>Allow web guest access</div><div className="muted">Users can use the web Mini App without a Telegram account</div></Grow><Switch checked={d.allowWebGuest} disabled={!write} onChange={(v) => setDraft({ ...draft, allowWebGuest: v })} label="Allow web guest" /></Row>
      <Row><Grow><div>Maintenance mode</div><div className="muted">Blocks new downloads while enabled</div></Grow><Switch checked={d.maintenance} disabled={!write} onChange={(v) => setDraft({ ...draft, maintenance: v })} label="Maintenance mode" /></Row>
      <Row><Grow><div>Result limit</div><div className="muted">Tracks shown per search (max 50)</div></Grow><input type="number" min={1} max={50} value={d.resultLimit} disabled={!write} onChange={(e) => setDraft({ ...draft, resultLimit: Number(e.target.value) })} style={{ maxWidth: 90 }} /></Row>
      <Row><Grow><div>Downloads enabled</div><div className="muted">When disabled, new download jobs are refused</div></Grow><Switch checked={d.downloadsEnabled} disabled={!write} onChange={(v) => setDraft({ ...draft, downloadsEnabled: v })} label="Downloads enabled" /></Row>
      <Row><Grow><div>Fallback enabled</div><div className="muted">When disabled, only the primary provider chain is used</div></Grow><Switch checked={d.fallbackEnabled} disabled={!write} onChange={(v) => setDraft({ ...draft, fallbackEnabled: v })} label="Fallback enabled" /></Row>
      {write && <div className="wrap" style={{ marginTop: 10 }}><Btn tone="primary" disabled={saving || !dirty} onClick={save}>{saving ? "…" : "Save"}</Btn></div>}
    </Card>
  );
}
