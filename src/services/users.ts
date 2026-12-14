import { and, count, eq, gte, inArray, ne } from "drizzle-orm";
import { db } from "@/db";
import { downloads, plans, users, type Plan, type User } from "@/db/schema";
import { cfg } from "@/lib/config";
import { effectivePlanKey } from "@/lib/quality";

export interface TgFrom {
  id: number;
  username?: string;
  first_name?: string;
  last_name?: string;
  language_code?: string;
}

export async function upsertTelegramUser(from: TgFrom): Promise<User> {
  const now = new Date();
  const [row] = await db
    .insert(users)
    .values({
      telegramId: from.id,
      username: from.username ?? null,
      firstName: from.first_name ?? null,
      lastName: from.last_name ?? null,
      languageCode: from.language_code ?? null,
    })
    .onConflictDoUpdate({
      target: users.telegramId,
      set: {
        username: from.username ?? null,
        firstName: from.first_name ?? null,
        lastName: from.last_name ?? null,
        languageCode: from.language_code ?? null,
        lastSeenAt: now,
        botBlocked: false,
      },
    })
    .returning();
  // Promote env-configured admins automatically.
  if (cfg().adminTelegramIds.includes(from.id) && row.role !== "admin") {
    const [u] = await db.update(users).set({ role: "admin" }).where(eq(users.id, row.id)).returning();
    return u;
  }
  return row;
}

export function isAdminUser(u: Pick<User, "role" | "telegramId">): boolean {
  return u.role === "admin" || cfg().adminTelegramIds.includes(u.telegramId);
}

export async function getUser(id: number): Promise<User | null> {
  const [u] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return u ?? null;
}

export async function setUserState(id: number, state: Record<string, unknown>) {
  await db.update(users).set({ state }).where(eq(users.id, id));
}

const planCache = new Map<string, { at: number; plan: Plan }>();

export async function getPlan(key: string): Promise<Plan> {
  const hit = planCache.get(key);
  if (hit && Date.now() - hit.at < 10_000) return hit.plan;
  let [p] = await db.select().from(plans).where(eq(plans.key, key)).limit(1);
  if (!p) [p] = await db.select().from(plans).where(eq(plans.key, "free")).limit(1);
  planCache.set(key, { at: Date.now(), plan: p });
  return p;
}

export function clearPlanCache() {
  planCache.clear();
}

export async function getUserPlan(u: User): Promise<Plan> {
  return getPlan(effectivePlanKey(u));
}

export function startOfUtcDay(d = new Date()): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export async function downloadsToday(userId: number, excludeJobId?: number): Promise<number> {
  const where = and(
    eq(downloads.userId, userId),
    gte(downloads.createdAt, startOfUtcDay()),
    inArray(downloads.status, ["queued", "processing", "done"]),
    excludeJobId ? ne(downloads.id, excludeJobId) : undefined,
  );
  const [r] = await db.select({ n: count() }).from(downloads).where(where);
  return r?.n ?? 0;
}

export async function activeJobs(userId: number, excludeJobId?: number): Promise<number> {
  const where = and(
    eq(downloads.userId, userId),
    inArray(downloads.status, ["queued", "processing"]),
    excludeJobId ? ne(downloads.id, excludeJobId) : undefined,
  );
  const [r] = await db.select({ n: count() }).from(downloads).where(where);
  return r?.n ?? 0;
}

export function dailyLimitFor(u: User, plan: Plan): number {
  return u.customDailyLimit ?? plan.dailyLimit;
}
