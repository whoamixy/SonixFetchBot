"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { adm, fmtAge, fmtDate, type Me } from "../lib/api";
import { notify, Head, Card, Row, Grow, Btn, Pill, Seg, Chips, Empty, Avatar, SkeletonCard, Modal, Alert } from "../lib/ui";
import { useLoad } from "../lib/ui";

interface UserLite {
  id: number;
  telegramId: number;
  username: string | null;
  firstName: string | null;
  plan: string;
  status: string;
  role: string;
  premiumUntil: string | null;
  customDailyLimit: number | null;
  languageCode: string | null;
  restrictedReason: string | null;
  lastSeenAt: string | null;
  createdAt: string | null;
}

interface UserDetail extends UserLite {
  downloads: { job: { id: number; status: string; quality: string | null; createdAt: string; error?: string | null }; title: string; artist: string }[];
  payments: { id: number; kind: string; amount: number; status: string; createdAt: string }[];
  favorites: number;
}

type SegFilter = "all" | "premium" | "free" | "restricted";

export default function UsersView({ me, can, query, sub, reload }: {
  me: Me;
  can: (p: string) => boolean;
  query: URLSearchParams;
  sub?: string;
  reload: () => void;
}) {
  const qstr = query.toString();
  const filterParam = (query.get("filter") ?? "all") as SegFilter;
  const [input, setInput] = useState(() => query.get("q") ?? "");
  const [sort, setSort] = useState<"recent" | "name" | "premium">("recent");
  const [selection, setSelection] = useState<number[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [modal, setModal] = useState<null | { kind: "grant" | "restrict" | "daily" | "message" | "role"; uid: number }>(null);
  const [bulkModal, setBulkModal] = useState(false);
  const [freePlan, setFreePlan] = useState<null | { key: string; dailyLimit: number; maxFileMb: number; maxBitrate: number; concurrentJobs: number; priority: number; priceStars: number; durationDays: number; active: boolean; name: string; description: string; features: string[] }>(null);
  const [freeDraft, setFreeDraft] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const [prevQ, setPrevQ] = useState(query.get("q") ?? "");
  const urlQ = query.get("q") ?? "";
  if (prevQ !== urlQ) { setPrevQ(urlQ); setInput(urlQ); }

  const write = can("users:write");
  const isSuper = me.role === "superadmin";

  const seg = (filterParam === "free" || filterParam === "premium" || filterParam === "restricted" ? filterParam : "all") as SegFilter;
  const listQ = query.get("q") ?? "";

  /* ------------------------------------------------------------- list */
  const [list, setList] = useState<{ items: UserLite[]; total: number; pageSize: number } | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const reqId = useRef(0);
  const [page, setPage] = useState(1);

  const fetchPage = useCallback(async (p: number, reset: boolean) => {
    const id = ++reqId.current;
    const qs = new URLSearchParams({ q: listQ, ...(seg === "free" ? {} : { filter: seg }), page: String(p) }).toString();
    try {
      const r = await adm<{ total: number; pageSize: number; items: UserLite[] }>(`users?${qs}`);
      if (id !== reqId.current) return;
      setList((prev) => {
        if (reset || !prev || prev.pageSize !== r.pageSize) return r;
        return { ...r, items: [...prev.items, ...r.items] };
      });
      setPage(p);
    } catch (e: any) {
      if (id !== reqId.current) return;
      setListError(e?.message ?? "Failed to load users");
    } finally {
      if (id === reqId.current) setListLoading(false);
    }
  }, [listQ, seg]);

  const [prevListKey, setPrevListKey] = useState(`${seg}|${listQ}`);
  const listKeyNow = `${seg}|${listQ}`;
  if (prevListKey !== listKeyNow) {
    setPrevListKey(listKeyNow);
    setList(null);
    setListLoading(true);
    setListError(null);
    setPage(1);
  }

  useEffect(() => {
    const t = setTimeout(() => void fetchPage(1, true), 0);
    return () => clearTimeout(t);
  }, [fetchPage]);

  /* ------------------------------------------------------------ detail */
  const detail = useLoad<{ user: UserDetail; downloads: UserDetail["downloads"]; payments: UserDetail["payments"]; favorites: number }>(
    selectedId !== null ? `users/${selectedId}` : null,
    0,
    [selectedId],
  );

  /* ------------------------------------------------------------ actions */
  const detailData = detail.data;
  const selectedUser: UserLite | null = detailData?.user ?? null;

  const items = useMemo(() => {
    const arr = [...(list?.items ?? [])];
    const filtered = seg === "free" ? arr.filter((u) => u.plan === "free" && u.status !== "restricted") : arr;
    if (sort === "name") filtered.sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    else if (sort === "premium") filtered.sort((a, b) => Number(b.plan === "premium") - Number(a.plan === "premium"));
    else filtered.sort((a, b) => (new Date(b.lastSeenAt ?? 0).getTime() - new Date(a.lastSeenAt ?? 0).getTime()));
    return filtered;
  }, [list, seg, sort]);

  const total = list?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (list?.pageSize ?? 25)));
  const hasNext = page < pages;
  const reloadList = () => void fetchPage(1, true);

  useEffect(() => {
    if (!can("write")) return;
    adm<{ items: any[] }>("plans").then((r) => {
      const free = (r?.items ?? []).find((p) => p.key === "free");
      if (free) setFreePlan(free);
    }).catch(() => undefined);
  }, [can]);

  async function saveFreeLimit() {
    if (freeDraft === null || !freePlan) return;
    const days = Number(freeDraft);
    if (!Number.isInteger(days) || days < 1 || days > 100000) { notify("Pick a limit between 1 and 100000", true); return; }
    setBusy(true);
    try {
      await adm("plans/free", { method: "PUT", body: { ...freePlan, dailyLimit: days } });
      setFreePlan({ ...freePlan, dailyLimit: days });
      setFreeDraft(null);
      notify("Free plan daily limit updated");
    } catch (e: any) {
      throw e;
    } finally { setBusy(false); }
  }

  async function doPatch(uid: number, body: Record<string, unknown>) {
    await adm(`users/${uid}`, { method: "PATCH", body });
    notify("Saved");
    reloadList();
    detail.reload();
  }

  async function restrict(uid: number, reason: string) {
    await doPatch(uid, { status: "restricted", reason: reason || undefined });
  }
  async function unrestrict(uid: number) {
    await doPatch(uid, { status: "active" });
  }
  async function grantPremium(uid: number, days: number) {
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > 3650) { notify("Days must be 1 to 3650", true); return; }
    await doPatch(uid, { grantPremiumDays: n });
  }
  async function setDailyLimit(uid: number, value: string) {
    const v = value.trim() === "" ? null : Number(value.trim());
    if (v !== null && (!Number.isInteger(v) || v < 0 || v > 100000)) { notify("Limit must be between 0 and 100000", true); return; }
    await doPatch(uid, { customDailyLimit: v });
  }
  async function setRole(uid: number, role: "user" | "admin") {
    if (uid === me.id) { notify("You cannot change your own role", true); return; }
    await doPatch(uid, { role });
  }
  async function revokePremium(uid: number) {
    await doPatch(uid, { revokePremium: true });
  }
  async function sendMessage(uid: number, text: string) {
    const telegramId = (detailData?.user as UserDetail | undefined)?.telegramId;
    if (!text.trim()) { notify("Enter a message", true); return; }
    if (!telegramId) { notify("This user has no Telegram ID", true); return; }
    await adm("broadcasts/preview", { method: "POST", body: { text: text.trim(), telegramId } });
    notify("Message sent");
  }
  async function bulkRestrict() {
    if (!selection.length) return;
    let ok = 0; let bad = 0;
    for (const id of selection) {
      try { await adm(`users/${id}`, { method: "PATCH", body: { status: "restricted" } }); ok++; }
      catch { bad++; }
    }
    notify(`${ok} restricted${bad ? ` · ${bad} failed` : ""}`, bad > 0);
    setSelection([]);
    reloadList();
  }

  return (
    <div className="stack">
      <Head
        title="Users"
        sub={`${total} member${total === 1 ? "" : "s"}`}
        action={selectedUser !== null ? <Btn onClick={() => setSelectedId(null)}>New selection</Btn> : undefined}
      />

      <div className="cols">
        <div className="stack">
          <Card>
            <form onSubmit={(e) => { e.preventDefault(); const v = input.trim(); window.location.hash = `#/users?${new URLSearchParams({ ...(v ? { q: v } : {}), ...(seg !== "all" ? { filter: seg } : {}) }).toString()}`; }}>
              <input type="search" placeholder="Search users…" aria-label="Search users" value={input} onChange={(e) => setInput(e.target.value)} />
            </form>
            <Seg
              ariaLabel="Filter"
              current={seg}
              options={[
                { id: "all", label: "All" },
                { id: "premium", label: "Premium" },
                { id: "free", label: "Free" },
                { id: "restricted", label: "Restricted" },
              ]}
              to={(id) => `#/users?${new URLSearchParams({ q: query.get("q") ?? "", ...(id === "all" ? {} : { filter: id }) }).toString()}`.replace(/\?$/, "")}
            />
            <Chips
              current={sort}
              onSelect={(v) => setSort(v)}
              options={[
                { id: "recent", label: "Recent" },
                { id: "name", label: "Name A–Z" },
                { id: "premium", label: "Premium first" },
              ]}
            />
          </Card>

          {selection.length > 0 && write && (
            <Alert title={`${selection.length} selected`} action={
              <div className="wrap">
                <Btn tone="warn" onClick={() => setBulkModal(true)}>Restrict selected</Btn>
                <Btn onClick={() => setSelection([])}>Clear</Btn>
              </div>
            }>Bulk actions are available.</Alert>
          )}

          <Card className="list">
            {listLoading ? (
              <><SkeletonCard /><SkeletonCard /><SkeletonCard /></>
            ) : listError && !list ? (
              <Empty><span className="errors">{listError}</span><div style={{ marginTop: 10 }}><Btn onClick={() => void fetchPage(1, true)} tone="primary">Retry</Btn></div></Empty>
            ) : items.length === 0 ? (
              <Empty>No users match — try a different filter or search.</Empty>
            ) : (
              items.map((u) => {
                const selected = selection.includes(u.id);
                return (
                  <Row key={u.id} selected={selectedId === u.id} onClick={() => setSelectedId(selectedId === u.id ? null : u.id)}>
                    <input
                      type="checkbox"
                      aria-label={`Select ${nameOf(u)}`}
                      checked={selected}
                      disabled={!write}
                      onChange={(e) => setSelection((s) => e.target.checked ? [...s, u.id] : s.filter((x) => x !== u.id))}
                      onClick={(e) => e.stopPropagation()}
                    />
                    <Avatar name={nameOf(u)} />
                    <Grow>
                      <div>{nameOf(u)}</div>
                      <div className="muted">@{u.username ?? "—"} · {u.telegramId}</div>
                    </Grow>
                    <Pill tone={u.plan === "premium" ? "ok" : ""}>{u.plan === "premium" ? "Premium" : "Free"}</Pill>
                    {u.status === "restricted" ? <Pill tone="warn">Restricted</Pill> : null}
                    <span className="muted">{fmtAge(u.lastSeenAt)}</span>
                  </Row>
                );
              })
            )}
          </Card>

          {hasNext ? <Btn onClick={() => void fetchPage(page + 1, false)}>Load more</Btn> : null}
        </div>

        <div className="stack sticky">
          {selectedUser === null ? (
            <Card title="Selected user"><div className="muted">Select a user to see details and actions.</div></Card>
          ) : detail.loading || !selectedUser ? (
            <><SkeletonCard height={140} /><SkeletonCard height={140} /></>
          ) : (
            <>
              <Card className="sticky">
                <Row>
                  <Avatar name={nameOf(selectedUser)} />
                  <Grow>
                    <div><b>{nameOf(selectedUser)}</b></div>
                    <div className="muted">@{selectedUser.username ?? "—"} · Telegram {selectedUser.telegramId}</div>
                  </Grow>
                  <Pill tone={selectedUser.plan === "premium" ? "ok" : ""}>{selectedUser.plan === "premium" ? "Premium" : "Free"}</Pill>
                </Row>
                {selectedUser.status === "restricted" ? <Alert><b>Restricted</b>{selectedUser.restrictedReason ? ` — ${selectedUser.restrictedReason}` : ""}</Alert> : null}
              </Card>

              <Card title="Details">
                <Row><Grow><div className="muted">Plan</div></Grow><span>{selectedUser.plan}</span></Row>
                <Row><Grow><div className="muted">Premium until</div></Grow><span>{selectedUser.premiumUntil ? fmtDate(selectedUser.premiumUntil) : "—"}</span></Row>
                <Row><Grow><div className="muted">Daily limit</div></Grow><span>{selectedUser.customDailyLimit !== null ? selectedUser.customDailyLimit : "Default (plan)"}</span></Row>
                <Row><Grow><div className="muted">Language</div></Grow><span>{selectedUser.languageCode ?? "—"}</span></Row>
                <Row><Grow><div className="muted">Last active</div></Grow><span>{fmtAge(selectedUser.lastSeenAt)}</span></Row>
                <Row><Grow><div className="muted">Joined</div></Grow><span>{fmtDate(selectedUser.createdAt)}</span></Row>
                <Row><Grow><div className="muted">Downloads</div></Grow><span>{detailData?.downloads?.length ?? 0}</span></Row>
                <Row><Grow><div className="muted">Payments</div></Grow><span>{detailData?.payments?.length ?? 0}</span></Row>
                <Row><Grow><div className="muted">Favorites</div></Grow><span>{detailData?.favorites ?? 0}</span></Row>
              </Card>

              {write && (
                <Card title="Actions">
                  <div className="grid2">
                    <Btn onClick={() => setModal({ kind: "grant", uid: selectedUser.id })}>Grant premium</Btn>
                    <Btn onClick={() => setModal({ kind: "daily", uid: selectedUser.id })}>Set daily limit</Btn>
                    <Btn onClick={() => setModal({ kind: "message", uid: selectedUser.id })}>Message</Btn>
                    <Btn onClick={() => setModal({ kind: "restrict", uid: selectedUser.id })} tone={selectedUser.status === "restricted" ? "default" : "warn"}>{selectedUser.status === "restricted" ? "Unrestrict" : "Restrict"}</Btn>
                    {selectedUser.plan === "premium" && <Btn onClick={() => revokePremium(selectedUser.id)}>Revoke premium</Btn>}
                  </div>
                  {selectedUser.customDailyLimit !== null && <Btn onClick={() => setDailyLimit(selectedUser.id, "")}>Reset daily limit</Btn>}
                </Card>
              )}

              {isSuper && (
                <Card title="Role">
                  <div className="wrap">
                    <Pill tone={selectedUser.role === "admin" ? "ok" : ""}>{selectedUser.role === "admin" ? "App admin" : "User"}</Pill>
                    <Btn disabled={selectedUser.id === me.id} onClick={() => setModal({ kind: "role", uid: selectedUser.id })}>Change role</Btn>
                  </div>
                </Card>
              )}

              {detailData?.downloads?.length ? (
                <Card title="History">
                  {detailData.downloads.slice(0, 10).map((h) => (
                    <Row key={h.job.id}>
                      <Grow>
                        <div>{h.title}</div>
                        <div className="muted">{h.artist} · {fmtDate(h.job.createdAt)} · {h.job.status}</div>
                      </Grow>
                      {h.job.quality ? <Pill>{h.job.quality}</Pill> : null}
                    </Row>
                  ))}
                </Card>
              ) : null}
            </>
          )}
        </div>
      </div>

      {can("write") && freePlan && (
        <Card title="Free plan — daily limit">
          <p className="muted">Applies to every free-tier user. 1–100000 downloads per day.</p>
          <div className="wrap">
            <input type="number" aria-label="Free plan daily limit" min={1} max={100000} value={freeDraft ?? freePlan.dailyLimit} onChange={(e) => setFreeDraft(Number(e.target.value))} />
            <Btn disabled={busy || freeDraft === null || freeDraft === freePlan.dailyLimit} onClick={saveFreeLimit}>Save limit</Btn>
          </div>
        </Card>
      )}

      {/* modals */}
      <Modal open={modal?.kind === "grant"} onClose={() => setModal(null)} title="Grant premium" note="Extends premium from the current expiry, or from now." confirmLabel="Grant" fields={[{ name: "days", label: "Days", type: "number", value: "30" }]} onConfirm={async (v) => { await grantPremium(modal!.uid, Number(v.days)); setModal(null); }} />
      <Modal open={modal?.kind === "daily"} onClose={() => setModal(null)} title="Set daily limit" note="Overrides the plan's default for this user. Leave blank to set the default (reset)." confirmLabel="Save" fields={[{ name: "value", label: "Downloads per day (blank = default)", type: "number" }]} onConfirm={async (v) => { await setDailyLimit(modal!.uid, v.value); setModal(null); }} />
      <Modal open={modal?.kind === "restrict"} onClose={() => setModal(null)} title={selectedUser?.status === "restricted" ? "Unrestrict user" : "Restrict user"} note={selectedUser?.status === "restricted" ? "Restores the user to active." : "Restricts downloads and keeps history."} danger={selectedUser?.status !== "restricted"} confirmLabel={selectedUser?.status === "restricted" ? "Unrestrict" : "Restrict"} fields={selectedUser?.status !== "restricted" ? [{ name: "reason", label: "Reason (optional)" }] : []} onConfirm={async (v) => { if (selectedUser?.status === "restricted") await unrestrict(modal!.uid); else await restrict(modal!.uid, v.reason ?? ""); setModal(null); }} />
      <Modal open={modal?.kind === "message"} onClose={() => setModal(null)} title="Message user" note="Sent to this user's Telegram via the bot." confirmLabel="Send" fields={[{ name: "text", label: "Message", type: "textarea", required: true }]} onConfirm={async (v) => { await sendMessage(modal!.uid, v.text); setModal(null); }} />
      <Modal open={modal?.kind === "role"} onClose={() => setModal(null)} title="Change role" note="Admins get write access to this panel's actions." confirmLabel="Save" danger fields={[{ name: "role", label: "Role", type: "select", selectOptions: ["user", "admin"], value: "admin" }]} onConfirm={async (v) => { await setRole(modal!.uid, v.role as "user" | "admin"); setModal(null); }} />
      <Modal open={bulkModal} onClose={() => setBulkModal(false)} title={`Restrict ${selection.length} user${selection.length === 1 ? "" : "s"}?`} note="They cannot download until unrestricted." danger confirmLabel="Restrict" expect="RESTRICT" onConfirm={async () => { await bulkRestrict(); setBulkModal(false); }} />
    </div>
  );
}

function nameOf(u: Pick<UserLite, "firstName" | "username" | "telegramId">): string {
  return (u?.firstName || u?.username || (u?.telegramId ? `@${u.telegramId}` : "Unknown")).toString();
}
