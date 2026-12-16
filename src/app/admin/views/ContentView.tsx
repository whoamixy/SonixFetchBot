"use client";

import { useEffect, useMemo, useState } from "react";
import { adm, type Me } from "../lib/api";
import { notify, useGuard, Head, Card, Row, Grow, Btn, Pill, Seg, Chips, ErrList, Switch, Field, Empty, Alert } from "../lib/ui";
import { parse, renderBubble, showErrors, unknownVars } from "../lib/format";

/* ------------------------------------------------------------------ types */

interface Branding { name: string; tagline: string; supportUsername: string; supportUrl: string; accent: string }
interface BotTexts { welcome: string; help: string; about: string; privacy: string; terms: string; premiumIntro: string; donateIntro: string; supportInfo: string }
interface Buttons { [k: string]: string }
interface Menu { items: string[] }
interface SystemInfo { ffmpeg: boolean }
interface QualitySource { name: string; value: string }

const TEXT_KEYS: { key: keyof BotTexts; label: string; hint: string }[] = [
  { key: "welcome", label: "Welcome", hint: "Sent on /start. Supports {name}, {brand}, {tagline}." },
  { key: "help", label: "Help", hint: "Sent on /help." },
  { key: "about", label: "About", hint: "Sent on /about." },
  { key: "privacy", label: "Privacy", hint: "Sent on /privacy." },
  { key: "terms", label: "Terms", hint: "Sent on /terms." },
  { key: "premiumIntro", label: "Premium intro", hint: "Sent when a user opens Premium." },
  { key: "donateIntro", label: "Donate intro", hint: "Sent when a user opens Donate." },
  { key: "supportInfo", label: "Support info", hint: "Sent on /support." },
];

const BUTTON_LABELS: Record<string, string> = {
  search: "Search", popular: "Popular", recent: "Recent", library: "Library", quality: "Quality",
  premium: "Premium", donate: "Donate", settings: "Settings", help: "Help", about: "About",
  miniapp: "Mini App", back: "Back", menu: "Menu",
};

interface EmojiEntry { custom_emoji_id: string; unicode_fallback: string }
import registry from "../../../bot/emoji-registry.json";
const EMOJI = registry as Record<string, EmojiEntry>;

const vars = (b: Branding, tagline: string) => ({ name: "Alex", brand: b.name, tagline });

/* ------------------------------------------------------------------ view */

export default function ContentView({ me, can, sub, query, reload }: {
  me: Me;
  can: (p: string) => boolean;
  sub?: string;
  query: URLSearchParams;
  reload: () => void;
}) {
  const write = can("write");
  const [section, setSection] = useState<"texts" | "buttons" | "emoji" | "quality">(
    sub === "buttons" || sub === "emoji" || sub === "quality" ? sub : "texts",
  );

  const [prevSub, setPrevSub] = useState(sub);
  if (prevSub !== sub) {
    setPrevSub(sub);
    setSection((sub === "buttons" || sub === "emoji" || sub === "quality") ? sub : "texts");
  }

  return (
    <div className="stack">
      <Head title="Content" sub="Bot texts · buttons · emoji · quality" />
      <Seg ariaLabel="Content sections" current={section} options={[
        { id: "texts", label: "Texts" },
        { id: "buttons", label: "Buttons" },
        { id: "emoji", label: "Emoji" },
        { id: "quality", label: "Quality" },
      ]} to={(id) => `#/content/${id}`} />

      {section === "texts" && <TextsSection me={me} can={can} />}
      {section === "buttons" && <ButtonsSection me={me} can={can} />}
      {section === "emoji" && <EmojiSection />}
      {section === "quality" && <QualitySection />}
    </div>
  );
}

/* ------------------------------------------------------------- texts */

function TextsSection({ me, can }: { me: Me; can: (p: string) => boolean }) {
  const write = can("write");
  const [texts, setTexts] = useState<BotTexts | null>(null);
  const [branding, setBranding] = useState<Branding | null>(null);
  const [error, setError] = useState("");
  const [key, setKey] = useState<keyof BotTexts>("welcome");
  const [drafts, setDrafts] = useState<Partial<Record<keyof BotTexts, string>>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    adm<Record<string, unknown>>("settings").then((r) => {
      setTexts(r["bot.texts"] as BotTexts);
      setBranding(r["bot.branding"] as Branding);
    }).catch((e) => setError(e?.message ?? "Failed to load bot texts"));
  }, []);

  const current = texts?.[key] ?? "";
  const dirty = drafts[key] !== undefined && drafts[key] !== current;
  const effective = dirty ? drafts[key]! : current;
  const parsed = useMemo(() => parse(effective), [effective]);
  const unknown = useMemo(() => unknownVars(effective), [effective]);
  const tagline = branding?.tagline ?? "Open-licensed music, delivered to Telegram";
  const anyDirty = Object.keys(drafts).some((k) => drafts[k as keyof BotTexts] !== texts?.[k as keyof BotTexts]);

  useGuard(() => anyDirty);

  async function save() {
    if (!texts) return;
    const errs = parsed.errors;
    if (errs.length) { notify(showErrors(errs), true); return; }
    setSaving(true);
    try {
      const res = await adm<BotTexts>("settings/bot.texts", { method: "PUT", body: { [key]: effective } });
      setTexts(res);
      setDrafts((d) => { const next = { ...d }; delete next[key]; return next; });
      notify("Bot texts saved");
    } catch (e: any) {
      notify(e?.message ?? "Save failed", true);
    } finally { setSaving(false); }
  }

  function setDraft(value: string) {
    setDrafts((d) => ({ ...d, [key]: value }));
  }

  function resetDraft() {
    setDrafts((d) => { const next = { ...d }; delete next[key]; return next; });
  }

  if (error && !texts) return <Card><ErrList errors={[error]} /></Card>;
  if (!texts) return <Card><p className="muted">Loading bot texts…</p></Card>;

  const b = branding ?? { name: "Melodia", tagline, supportUsername: "", supportUrl: "", accent: "#b8d65b" };

  return (
    <div className="stack">
      <Seg ariaLabel="Text" current={key} options={TEXT_KEYS.map((t) => ({ id: t.key, label: t.label }))} onSelect={(k) => setKey(k)} />
      <Card>
        <p className="muted">{TEXT_KEYS.find((t) => t.key === key)?.hint}</p>
        <Field label={TEXT_KEYS.find((t) => t.key === key)?.label ?? key}>
          <textarea rows={12} value={effective} disabled={!write} onChange={(e) => setDraft(e.target.value)} />
        </Field>
        <div className="wrap" style={{ marginTop: 10 }}>
          {unknown.length ? <span className="errors">Unknown variables: {unknown.map((v) => `{${v}}`).join(", ")}</span> : null}
          <span className="muted">{parsed.length} / 4096 chars</span>
        </div>
        <h3 className="label" style={{ margin: "14px 0 8px" }}>Live preview</h3>
        <div className="bubble" dangerouslySetInnerHTML={{ __html: renderBubble(effective, vars(b, tagline)) }} />
        {parsed.errors.length > 0 && <div style={{ marginTop: 10 }}><ErrList errors={parsed.errors} /></div>}
        {write && (
          <div className="wrap" style={{ marginTop: 12 }}>
            <Btn type="button" tone="primary" disabled={saving || !dirty || parsed.errors.length > 0} onClick={save}>{saving ? "…" : "Save changes"}</Btn>
            {dirty && <Btn onClick={resetDraft}>Reset</Btn>}
          </div>
        )}
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------- buttons */

function ButtonsSection({ me, can }: { me: Me; can: (p: string) => boolean }) {
  const write = can("write");
  const [buttons, setButtons] = useState<Buttons | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [drafts, setDrafts] = useState<Partial<Buttons>>({});
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    adm<Record<string, unknown>>("settings").then((r) => {
      setButtons(r["bot.buttons"] as Buttons);
      setMenu(r["bot.menu"] as Menu);
    }).catch((e) => setError(e?.message ?? "Failed to load bot buttons"));
  }, []);

  const effLabel = (k: string) => drafts[k] ?? buttons?.[k] ?? "";
  const dirtyKeys = Object.keys(drafts);

  useGuard(() => dirty);

  async function save() {
    if (!buttons || !menu) return;
    setSaving(true);
    try {
      const next: Buttons = { ...buttons };
      for (const k of dirtyKeys) next[k] = drafts[k] ?? buttons[k];
      const res = await adm<Buttons>("settings/bot.buttons", { method: "PUT", body: next });
      setButtons(res);
      setDrafts({}); setDirty(false);
      notify("Buttons saved");
    } catch (e: any) { notify(e?.message ?? "Save failed", true); } finally { setSaving(false); }
  }

  async function saveMenu(nextItems: string[]) {
    if (!menu) return;
    setBusy(true);
    try {
      const res = await adm<Menu>("settings/bot.menu", { method: "PUT", body: { items: nextItems } });
      setMenu(res);
      notify("Menu saved");
    } catch (e: any) { notify(e?.message ?? "Save failed", true); } finally { setBusy(false); }
  }
  const swapItem = (i: number, j: number) => {
    if (!menu || i < 0 || j < 0 || i >= menu.items.length || j >= menu.items.length) return;
    const next = [...menu.items];
    const t = next[i]; next[i] = next[j]; next[j] = t;
    void saveMenu(next);
  };


  if (error && !buttons) return <Card><ErrList errors={[error]} /></Card>;
  if (!buttons || !menu) return <Card><p className="muted">Loading…</p></Card>;

  return (
    <div className="stack start-pad">
      <Card title="Button labels" right={<span className="muted">{dirty ? "Unsaved changes" : "Saved"}</span>}>
        {Object.entries(BUTTON_LABELS).map(([k, label]) => (
          <Row key={k}>
            <Grow>
              <div className="muted">{label}</div>
              <div className="muted" style={{ textTransform: "uppercase", letterSpacing: ".05em", fontSize: 11 }}>{k}</div>
            </Grow>
            <input aria-label={`Label for ${k}`} value={effLabel(k)} disabled={!write} onChange={(e) => { setDrafts((d) => ({ ...d, [k]: e.target.value })); setDirty(true); }} style={{ maxWidth: 260, textAlign: "right" }} />
          </Row>
        ))}
        {write && <div className="wrap" style={{ marginTop: 10 }}><Btn tone="primary" disabled={saving || !dirty} onClick={save}>{saving ? "…" : "Save buttons"}</Btn>{dirty && <Btn onClick={() => { setDrafts({}); setDirty(false); }}>Reset</Btn>}</div>}
      </Card>

      {write && (
        <Card title="Menu order" right={<span className="muted">{menu.items.length} items</span>}>
          <div className="wrap">
            {menu.items.map((item, i) => (
              <span key={item} className="pill">{i + 1}. {BUTTON_LABELS[item] ?? item}</span>
            ))}
          </div>
          <div className="wrap" style={{ marginTop: 10 }}>
            {menu.items.map((item, i) => (
              <span key={`btn-${item}`} className="wrap" style={{ gap: 6 }}>
                <Btn disabled={i === 0} onClick={() => swapItem(i, i - 1)}>↑</Btn>
                <Btn disabled={i === menu.items.length - 1} onClick={() => swapItem(i, i + 1)}>↓</Btn>
              </span>
            ))}
          </div>
          <div className="wrap" style={{ marginTop: 10 }}>
            {Object.keys(BUTTON_LABELS).filter((k) => !menu.items.includes(k)).map((k) => (
              <Btn key={`add-${k}`} onClick={() => saveMenu([...menu.items, k])}>+ {BUTTON_LABELS[k]}</Btn>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- emoji */

function EmojiSection() {
  const entries = Object.entries(EMOJI);
  return (
    <div className="stack">
      <Card>
        <p className="muted">
          The bot renders animated Telegram emoji via <code>&lt;tg-emoji&gt;</code> when a <code>custom_emoji_id</code> is configured.
          Buttons stay plain Unicode (Telegram buttons cannot embed animated emoji). IDs live in
          <code> src/bot/emoji-registry.json</code> — they are code, not admin settings, so they are shown here read-only.
        </p>
      </Card>
      <Card className="list">
        {entries.map(([name, e]) => (
          <Row key={name}>
            <Grow>
              <div><code>{name}</code></div>
              <div className="muted">{e.custom_emoji_id ? `ID ${e.custom_emoji_id}` : "Not configured"}</div>
            </Grow>
            <span className="emoji-bob" style={{ fontSize: 22 }} aria-label={`Fallback for ${name}`}>{e.unicode_fallback}</span>
            <Pill tone={e.custom_emoji_id ? "ok" : ""}>{e.custom_emoji_id ? "Animated" : "Fallback"}</Pill>
          </Row>
        ))}
      </Card>
      <Alert>
        <b>How to add a custom emoji</b> — send an animated emoji to any helper bot, copy its ID from the
        message entities JSON, and paste it into <code>src/bot/emoji-registry.json</code> under the right name. Never invent IDs.
      </Alert>
    </div>
  );
}

/* ------------------------------------------------------------- quality */

function QualitySection() {
  const [system, setSystem] = useState<SystemInfo | null>(null);
  useEffect(() => {
    adm<SystemInfo>("system").then((r) => setSystem(r as SystemInfo)).catch(() => setSystem({ ffmpeg: false }));
  }, []);

  const choices = [
    { value: "original", label: "Original", note: "Deliver the source file untouched. No ffmpeg needed." },
    { value: "320", label: "MP3 320 kbps", note: "Requires ffmpeg; never upscales a lower-quality source." },
    { value: "192", label: "MP3 192 kbps", note: "Requires ffmpeg; never upscales a lower-quality source." },
    { value: "128", label: "MP3 128 kbps", note: "Requires ffmpeg; never upscales a lower-quality source." },
  ];

  return (
    <div className="stack">
      <Card>
        <h3 className="label" style={{ margin: 0 }}>Server availability</h3>
        <div className="row" style={{ marginTop: 8 }}>
          <Grow><div>ffmpeg</div><div className="muted">Needed to convert/transcode audio</div></Grow>
          <Pill tone={system ? (system.ffmpeg ? "ok" : "warn") : ""}>{system === null ? "…" : system.ffmpeg ? "Available" : "Not available"}</Pill>
        </div>
      </Card>

      <Card title="Supported choices">
        {choices.map((c) => (
          <Row key={c.value}>
            <Grow>
              <div>{c.label}</div>
              <div className="muted">{c.note}</div>
            </Grow>
            <Pill tone={c.value === "original" ? "ok" : ""}>{c.value === "original" ? "Always" : "ffmpeg"}</Pill>
          </Row>
        ))}
      </Card>

      <Alert>
        <b>How quality works</b> — a user picks their quality; the bot transcodes <i>down only</i>, never up.
        If the source is lower than the requested quality, the original is delivered. Conversions are
        unavailable on this server when ffmpeg is missing, so all downloads deliver the original file.
      </Alert>

      <Card title="Per-user quality">
        <p className="muted">Users set their own quality inside the bot (Settings → Quality). The admin panel
          shows a user&apos;s choice on their detail page — it cannot be set globally (none is stored in the
          live database).</p>
      </Card>
    </div>
  );
}

