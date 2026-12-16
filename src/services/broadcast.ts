import { and, asc, count, eq, gt, gte, isNotNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { broadcasts, users } from "@/db/schema";
import { sendMessage, TelegramError } from "@/bot/telegram";
import { log } from "@/lib/log";

export const AUDIENCES = ["all", "premium", "free", "active"] as const;
export type Audience = (typeof AUDIENCES)[number];

export function audienceFilter(a: Audience): SQL {
  const base = and(eq(users.botBlocked, false), eq(users.isGuest, false), eq(users.status, "active"))!;
  const now = new Date();
  switch (a) {
    case "premium":
      return and(base, ne(users.plan, "free"), isNotNull(users.premiumUntil), gt(users.premiumUntil, now))!;
    case "free":
      return and(base, or(eq(users.plan, "free"), lte(users.premiumUntil, now)))!;
    case "active":
      return and(base, gte(users.lastSeenAt, new Date(now.getTime() - 30 * 86400_000)))!;
    default:
      return base;
  }
}

export async function startBroadcast(id: number): Promise<void> {
  const [b] = await db.select().from(broadcasts).where(eq(broadcasts.id, id)).limit(1);
  if (!b || b.status !== "draft") throw new Error("Only draft broadcasts can be started");
  const [{ n }] = await db.select({ n: count() }).from(users).where(audienceFilter(b.audience as Audience));
  await db.update(broadcasts).set({ status: "sending", total: n, runAt: null, startedAt: new Date() }).where(eq(broadcasts.id, id));
}

let ticking = false;
const BATCH = 25; // ≈25 msgs/s with a 1s tick, under Telegram's ~30 msgs/s global limit

/** Processes one batch for each sending broadcast. Safe to call from several instances (cursor claim is atomic). */
export async function tickBroadcasts(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    // Promote due scheduled drafts into the sending queue (atomic claim per broadcast).
    const due = await db.select().from(broadcasts)
      .where(and(eq(broadcasts.status, "draft"), isNotNull(broadcasts.runAt), lte(broadcasts.runAt, new Date())));
    for (const d of due) {
      const [{ n }] = await db.select({ n: count() }).from(users).where(audienceFilter(d.audience as Audience));
      const claimed = await db.update(broadcasts).set({ status: "sending", total: n, runAt: null, startedAt: new Date() })
        .where(and(eq(broadcasts.id, d.id), eq(broadcasts.status, "draft"))).returning({ id: broadcasts.id });
      if (claimed.length === 0) continue;
      log("info", "bot", "Scheduled broadcast started", { broadcastId: d.id });
    }
    const active = await db.select().from(broadcasts).where(eq(broadcasts.status, "sending"));
    for (const b of active) {
      const batch = await db
        .select({ id: users.id, tg: users.telegramId })
        .from(users)
        .where(and(audienceFilter(b.audience as Audience), gt(users.id, b.cursor)))
        .orderBy(asc(users.id))
        .limit(BATCH);
      if (batch.length === 0) {
        await db.update(broadcasts).set({ status: "done", finishedAt: new Date() }).where(and(eq(broadcasts.id, b.id), eq(broadcasts.status, "sending")));
        continue;
      }
      const newCursor = batch[batch.length - 1].id;
      const claimed = await db.update(broadcasts).set({ cursor: newCursor }).where(and(eq(broadcasts.id, b.id), eq(broadcasts.cursor, b.cursor), eq(broadcasts.status, "sending"))).returning({ id: broadcasts.id });
      if (claimed.length === 0) continue; // another instance took this batch

      let sent = 0;
      let failed = 0;
      let blocked = 0;
      for (const u of batch) {
        try {
          await sendMessage(u.tg, b.text);
          sent++;
        } catch (e) {
          if (e instanceof TelegramError && (e.code === 403 || /blocked|deactivated|chat not found/i.test(e.message))) {
            blocked++;
            await db.update(users).set({ botBlocked: true }).where(eq(users.id, u.id));
          } else {
            failed++;
            log("warn", "bot", "Broadcast delivery failed", { broadcastId: b.id, error: e instanceof Error ? e.message : String(e) });
          }
        }
      }
      await db
        .update(broadcasts)
        .set({ sent: sql`${broadcasts.sent} + ${sent}`, failed: sql`${broadcasts.failed} + ${failed}`, blocked: sql`${broadcasts.blocked} + ${blocked}` })
        .where(eq(broadcasts.id, b.id));
    }
  } finally {
    ticking = false;
  }
}
