"use client";

import { useState } from "react";
import { adm, fmtDate, fmtStars, type Me } from "../lib/api";
import { notify, Head, Card, Row, Grow, Btn, Pill, Chips, Empty, SkeletonCard, ErrList, Modal, useLoad } from "../lib/ui";

type Status = "paid" | "pending" | "refunded" | "failed";
type Kind = "premium" | "donation";

interface PaymentRow {
  p: {
    id: number; userId: number; kind: Kind; planKey: string | null; amount: number; currency: string;
    status: Status; donorPublic: boolean; createdAt: string; paidAt: string | null; refundedAt: string | null;
  };
  username: string | null;
  firstName: string | null;
  telegramId: number;
}

const STATUS_TONE = (s: Status): "ok" | "warn" | "" => (s === "paid" ? "ok" : s === "refunded" ? "" : "warn");

export default function PaymentsView({ me, can, sub, reload }: { me: Me; can: (p: string) => boolean; sub?: string; reload: () => void }) {
  const refund = can("refund");
  const [filter, setFilter] = useState<Status | "all">((sub as Status | "all") ?? "all");
  const [prevSub, setPrevSub] = useState(sub);
  if (prevSub !== sub) {
    setPrevSub(sub);
    if (sub) setFilter(sub as Status);
  }
  const { data, error, loading, reload: reloadPayments } = useLoad<{ items: PaymentRow[] }>(
    `payments${filter === "all" ? "" : `?status=${filter}`}`, 0, [filter],
  );
  const [confirm, setConfirm] = useState<PaymentRow | null>(null);
  const [busy, setBusy] = useState(false);

  const items = data?.items ?? [];
  const paid = items.filter((i) => i.p.status === "paid").reduce((s, i) => s + i.p.amount, 0);

  async function refundPayment(id: number) {
    if (!confirm) return;
    setBusy(true);
    try {
      await adm(`payments/${id}/refund`, { method: "POST" });
      setConfirm(null);
      notify("Refunded");
      reloadPayments();
    } catch (e: any) { notify(e?.message ?? "Refund failed", true); }
    finally { setBusy(false); }
  }

  return (
    <div className="stack">
      <Head title="Payments" sub={`${items.length} shown · ${paid} Stars paid (shown)`} />

      <div className="wrap">
        <Chips<"all" | Status>
          current={filter}
          onSelect={(v) => setFilter(v)}
          ariaLabel="Payment status"
          options={["all", "paid", "pending", "refunded", "failed"].map((s) => ({ id: s as "all" | Status, label: s[0].toUpperCase() + s.slice(1) }))}
        />
      </div>

      <Card title={`Payments (${items.length})`}>
        {loading ? (
          <><SkeletonCard /><SkeletonCard /></>
        ) : error && !data ? (
          <Empty><span className="errors">{error}</span><div style={{ marginTop: 10 }}><Btn onClick={reloadPayments} tone="primary">Retry</Btn></div></Empty>
        ) : items.length === 0 ? (
          <Empty>No payments{filter !== "all" ? ` with status “${filter}”` : ""}.</Empty>
        ) : (
          items.map((i) => (
            <Row key={i.p.id}>
              <Grow>
                <div className="wrap"><b>{i.p.kind === "premium" ? "Premium" : "Donation"}</b>{i.p.planKey ? <span className="muted"> · {i.p.planKey}</span> : null}</div>
                <div className="muted">{i.username ? `@${i.username}` : i.firstName ?? `#${i.p.userId}`} · {fmtDate(i.p.createdAt)}</div>
              </Grow>
              <div style={{ textAlign: "right", marginRight: 12 }}>
                <div><b>{fmtStars(i.p.amount)}</b></div>
                <div className="muted">{i.p.currency}</div>
              </div>
              <Pill tone={STATUS_TONE(i.p.status)}>{i.p.status}</Pill>
              {refund && i.p.status === "paid" ? <Btn onClick={() => setConfirm(i)}>Refund</Btn> : null}
            </Row>
          ))
        )}
      </Card>

      <Modal
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title="Refund payment?"
        note={confirm ? `${fmtStars(confirm.p.amount)} to ${confirm.username ? `@${confirm.username}` : "this user"} — the payment will be refunded via Telegram.` : ""}
        danger confirmLabel="Refund" expect="REFUND"
        onConfirm={async () => { if (confirm) await refundPayment(confirm.p.id); }}
      />
    </div>
  );
}
