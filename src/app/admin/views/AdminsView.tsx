"use client";

import { useState } from "react";
import { adm, fmtDate, type Me } from "../lib/api";
import { notify, Head, Card, Row, Grow, Btn, Pill, Empty, SkeletonCard, ErrList, Modal, useLoad, Switch } from "../lib/ui";

interface AdminRow { id: number; username: string; role: "superadmin" | "admin" | "support"; disabled: boolean; lastLoginAt: string | null }

export default function AdminsView({ me, can, reload }: { me: Me; can: (p: string) => boolean; reload: () => void }) {
  const superadmin = me.role === "superadmin";
  const { data, error, loading, reload: reloadAdmins } = useLoad<{ items: AdminRow[] }>("admins", 0, []);
  const [mode, setMode] = useState<"list" | "create" | "edit">("list");
  const [editing, setEditing] = useState<AdminRow | null>(null);
  const [errorText, setErrorText] = useState("");

  const items = data?.items ?? [];

  async function toggle(id: number, disabled: boolean) {
    if (!superadmin) return;
    if (id === me.id) { notify("You cannot disable your own account", true); return; }
    await adm(`admins/${id}`, { method: "PATCH", body: { disabled } });
    notify(disabled ? "Account disabled" : "Account enabled");
    reloadAdmins();
  }


  if (!superadmin) {
    return (<div className="stack"><Head title="Admins" sub="Only superadmins can manage accounts" /><Card><p className="muted">You need the <b>superadmin</b> role to view or manage this page.</p></Card></div>);
  }

  if (mode === "create") {
    return <CreateAdmin me={me} onDone={() => { setMode("list"); reloadAdmins(); }} onCancel={() => setMode("list")} />;
  }

  return (
    <div className="stack">
      <Head title="Admins" sub={`${items.length} account${items.length === 1 ? "" : "s"}`} action={<Btn tone="primary" onClick={() => setMode("create")}>New admin</Btn>} />

      {error && !data ? (
        <Card><ErrList errors={[error]} /><div style={{ marginTop: 10 }}><Btn onClick={reloadAdmins} tone="primary">Retry</Btn></div></Card>
      ) : loading ? (
        <Card><SkeletonCard height={110} /><SkeletonCard height={110} /></Card>
      ) : items.length === 0 ? (
        <Empty>No admin accounts yet.</Empty>
      ) : (
        <div className="stack">
          {items.map((a) => (
            <Card key={a.id}>
              <Row>
                <Grow>
                  <div><b>{a.username}</b> {a.id === me.id ? <Pill>You</Pill> : null} {a.disabled ? <Pill tone="warn">Disabled</Pill> : null}</div>
                  <div className="muted">{a.role} · last login {fmtDate(a.lastLoginAt)}</div>
                </Grow>
                <div className="wrap">
                  {a.disabled ? <Btn onClick={() => toggle(a.id, false)}>Enable</Btn> : <Btn disabled={a.id === me.id} onClick={() => toggle(a.id, true)}>Disable</Btn>}
                  <Btn onClick={() => { setEditing(a); }}>Edit</Btn>
                </div>
              </Row>
            </Card>
          ))}
        </div>
      )}

      <Modal open={!!editing} onClose={() => setEditing(null)} title={`Edit ${editing?.username}`} note="Change the role or set a new password. Leave password blank to keep the current one." confirmLabel="Save" fields={[
        { name: "role", label: "Role", type: "select", selectOptions: ["superadmin", "admin", "support"], value: editing?.role ?? "admin" },
        { name: "password", label: "New password (10+ chars)", type: "password", placeholder: "Leave blank to keep" },
      ]} onConfirm={async (v) => {
        if (!editing) return;
        const body: Record<string, unknown> = { role: v.role };
        if (v.password.trim()) body.password = v.password;
        await adm(`admins/${editing.id}`, { method: "PATCH", body });
        setEditing(null);
        notify("Saved");
        reloadAdmins();
      }} />
    </div>
  );
}

function CreateAdmin({ me, onDone, onCancel }: { me: Me; onDone: () => void; onCancel: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"superadmin" | "admin" | "support">("admin");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function create() {
    if (!username.trim() || password.length < 10) { setError("Username (3+) and password (10+) required"); return; }
    setBusy(true); setError("");
    try {
      await adm("admins", { method: "POST", body: { username: username.trim(), password, role } });
      notify("Admin created");
      onDone();
    } catch (e: any) { setError(e?.message ?? "Failed to create"); setBusy(false); }
  }

  return (
    <div className="stack">
      <Head title="New admin" sub="Create an account (superadmin only)" back="#/admins" />
      <Card>
        {error ? <ErrList errors={[error]} /> : null}
        <label className="field"><span className="label">Username</span><input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="e.g. sara" autoFocus /></label>
        <label className="field"><span className="label">Password (10+)</span><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 10 characters" /></label>
        <label className="field"><span className="label">Role</span>
          <select value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
            <option value="superadmin">Superadmin</option>
            <option value="admin">Admin</option>
            <option value="support">Support</option>
          </select>
        </label>
        <div className="wrap">
          <Btn tone="primary" disabled={busy} onClick={create}>{busy ? "…" : "Create"}</Btn>
          <Btn onClick={onCancel}>Cancel</Btn>
        </div>
      </Card>
    </div>
  );
}
