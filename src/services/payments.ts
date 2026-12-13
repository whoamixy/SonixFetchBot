import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { payments, plans, users, type Payment, type User } from "@/db/schema";
import { tg } from "@/bot/telegram";
import { log } from "@/lib/log";
import { addPremiumDays } from "@/lib/quality";
import { getSetting } from "@/lib/settings";

export class PaymentError extends Error {}

export function parsePayload(p: string | undefined): { paymentId: number; nonce: string } | null {
  const m = /^pay:(\d{1,9}):([a-f0-9]{24})$/.exec(p ?? "");
  return m ? { paymentId: Number(m[1]), nonce: m[2] } : null;
}

export interface InvoiceSpec {
  paymentId: number;
  title: string;
  description: string;
  payload: string;
  currency: "XTR";
  prices: { label: string; amount: number }[];
}

/** Creates a pending payment row and returns Telegram invoice parameters (Stars, no provider token). */
export async function createInvoice(user: User, req: { kind: "premium"; planKey: string } | { kind: "donation"; amount: number }): Promise<InvoiceSpec> {
  const brand = (await getSetting("bot.branding")).name;
  const nonce = crypto.randomBytes(12).toString("hex");
  if (req.kind === "premium") {
    const [plan] = await db.select().from(plans).where(eq(plans.key, req.planKey)).limit(1);
    if (!plan || !plan.active || plan.priceStars <= 0) throw new PaymentError("This plan is not available for purchase");
    const [p] = await db.insert(payments).values({ userId: user.id, kind: "premium", planKey: plan.key, amount: plan.priceStars, nonce }).returning();
    return {
      paymentId: p.id,
      title: `${plan.name} — ${plan.durationDays} days`,
      description: `${brand} ${plan.name} membership for ${plan.durationDays} days.`.slice(0, 255),
      payload: `pay:${p.id}:${nonce}`,
      currency: "XTR",
      prices: [{ label: `${plan.name} ${plan.durationDays}d`, amount: plan.priceStars }],
    };
  }
  const don = await getSetting("bot.donation");
  if (!don.enabled) throw new PaymentError("Donations are currently disabled");
  if (!don.amounts.includes(req.amount)) throw new PaymentError("Invalid donation amount");
  const [p] = await db.insert(payments).values({ userId: user.id, kind: "donation", amount: req.amount, nonce }).returning();
  return {
    paymentId: p.id,
    title: `Donate to ${brand}`,
    description: `Support ${brand} with ${req.amount} Telegram Stars.`.slice(0, 255),
    payload: `pay:${p.id}:${nonce}`,
    currency: "XTR",
    prices: [{ label: "Donation", amount: req.amount }],
  };
}

export const invoiceBody = (s: InvoiceSpec) => ({ title: s.title, description: s.description, payload: s.payload, currency: s.currency, prices: s.prices, provider_token: "" });

/** Server-side validation of a pre_checkout_query. Returns an error string to reject. */
export async function validatePreCheckout(q: { from: { id: number }; currency: string; total_amount: number; invoice_payload: string }): Promise<string | null> {
  const parsed = parsePayload(q.invoice_payload);
  if (!parsed) return "Invalid payment request";
  const [row] = await db
    .select({ p: payments, tg: users.telegramId })
    .from(payments)
    .innerJoin(users, eq(users.id, payments.userId))
    .where(eq(payments.id, parsed.paymentId))
    .limit(1);
  if (!row || row.p.nonce !== parsed.nonce) return "Unknown payment";
  if (row.p.status !== "pending") return "This invoice was already used";
  if (row.tg !== q.from.id) return "This invoice belongs to another account";
  if (q.currency !== "XTR" || q.total_amount !== row.p.amount) return "Amount mismatch";
  return null;
}

export type PaymentOutcome =
  | { status: "activated"; payment: Payment; premiumUntil: Date }
  | { status: "donation"; payment: Payment }
  | { status: "duplicate" }
  | { status: "rejected"; reason: string };

/** Applies a successful_payment message. Idempotent and verified against the pending row. */
export async function applySuccessfulPayment(
  sp: { currency: string; total_amount: number; invoice_payload: string; telegram_payment_charge_id: string },
  fromTelegramId: number,
): Promise<PaymentOutcome> {
  const parsed = parsePayload(sp.invoice_payload);
  if (!parsed || !sp.telegram_payment_charge_id) return { status: "rejected", reason: "bad payload" };

  const [dupe] = await db.select({ id: payments.id }).from(payments).where(eq(payments.chargeId, sp.telegram_payment_charge_id)).limit(1);
  if (dupe) return { status: "duplicate" };

  try {
    return await db.transaction(async (tx) => {
      const [owner] = await tx
        .select({ tg: users.telegramId })
        .from(payments)
        .innerJoin(users, eq(users.id, payments.userId))
        .where(eq(payments.id, parsed.paymentId))
        .limit(1);
      if (!owner || owner.tg !== fromTelegramId) return { status: "rejected", reason: "owner mismatch" } as PaymentOutcome;

      const [paid] = await tx
        .update(payments)
        .set({ status: "paid", chargeId: sp.telegram_payment_charge_id, paidAt: new Date() })
        .where(and(eq(payments.id, parsed.paymentId), eq(payments.nonce, parsed.nonce), eq(payments.status, "pending"), eq(payments.amount, sp.total_amount), eq(payments.currency, sp.currency)))
        .returning();
      if (!paid) return { status: "rejected", reason: "no matching pending payment" } as PaymentOutcome;

      if (paid.kind === "premium" && paid.planKey) {
        const [plan] = await tx.select().from(plans).where(eq(plans.key, paid.planKey)).limit(1);
        const [u] = await tx.select().from(users).where(eq(users.id, paid.userId)).limit(1);
        const until = addPremiumDays(u.premiumUntil, plan?.durationDays ?? 30);
        await tx.update(users).set({ plan: paid.planKey, premiumUntil: until }).where(eq(users.id, u.id));
        return { status: "activated", payment: paid, premiumUntil: until } as PaymentOutcome;
      }
      return { status: "donation", payment: paid } as PaymentOutcome;
    });
  } catch (e) {
    // unique violation on charge_id = concurrent duplicate delivery
    if (e instanceof Error && /unique|duplicate/i.test(e.message + String((e as { cause?: unknown }).cause))) return { status: "duplicate" };
    throw e;
  }
}

/** Refund via Telegram, then mark refunded and roll back premium time. */
export async function refundPayment(paymentId: number): Promise<void> {
  const [row] = await db.select({ p: payments, tgId: users.telegramId }).from(payments).innerJoin(users, eq(users.id, payments.userId)).where(eq(payments.id, paymentId)).limit(1);
  if (!row) throw new PaymentError("Payment not found");
  if (row.p.status !== "paid" || !row.p.chargeId) throw new PaymentError("Only paid payments can be refunded");
  await tg("refundStarPayment", { user_id: row.tgId, telegram_payment_charge_id: row.p.chargeId });
  await db.transaction(async (tx) => {
    await tx.update(payments).set({ status: "refunded", refundedAt: new Date() }).where(eq(payments.id, paymentId));
    if (row.p.kind === "premium" && row.p.planKey) {
      const [plan] = await tx.select().from(plans).where(eq(plans.key, row.p.planKey)).limit(1);
      const [u] = await tx.select().from(users).where(eq(users.id, row.p.userId)).limit(1);
      if (u.premiumUntil) {
        const next = new Date(u.premiumUntil.getTime() - (plan?.durationDays ?? 30) * 86400_000);
        const active = next.getTime() > Date.now();
        await tx.update(users).set({ premiumUntil: active ? next : null, plan: active ? u.plan : "free" }).where(eq(users.id, u.id));
      }
    }
  });
  log("info", "payment", "Payment refunded", { paymentId });
}
