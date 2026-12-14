import { count } from "drizzle-orm";
import { db } from "@/db";
import { adminUsers, plans } from "@/db/schema";
import { cfg } from "@/lib/config";
import { log } from "@/lib/log";
import { hashPassword } from "@/lib/security";
import { ensureProviderRows } from "@/providers/registry";

let seeded = false;

/** Idempotent defaults: plans, providers, and (optionally) the first admin from env. */
export async function ensureSeed(): Promise<void> {
  if (seeded) return;
  await db
    .insert(plans)
    .values([
      {
        key: "free",
        name: "Free",
        description: "Everything you need to get started.",
        dailyLimit: 5,
        maxFileMb: 20,
        maxBitrate: 192,
        concurrentJobs: 1,
        priority: 0,
        priceStars: 0,
        durationDays: 0,
        features: ["5 downloads per day", "Up to 20 MB files", "Up to 192 kbps conversion", "Standard queue"],
        sortOrder: 0,
      },
      {
        key: "premium",
        name: "Premium",
        description: "Unlimited downloads, original quality and priority processing.",
        dailyLimit: -1, // -1 = unlimited
        maxFileMb: 50,
        maxBitrate: 0,
        concurrentJobs: 3,
        priority: 10,
        priceStars: 250,
        durationDays: 30,
        features: ["Unlimited downloads", "Up to 50 MB files", "Original quality", "Priority queue", "Premium badge"],
        sortOrder: 1,
      },
    ])
    .onConflictDoNothing();
  await ensureProviderRows();

  const c = cfg();
  const [{ n }] = await db.select({ n: count() }).from(adminUsers);
  if (n === 0 && c.adminUsername && c.adminPassword) {
    await db.insert(adminUsers).values({ username: c.adminUsername.toLowerCase(), passwordHash: hashPassword(c.adminPassword), role: "superadmin" }).onConflictDoNothing();
    log("info", "security", "Initial superadmin created from environment");
  }
  seeded = true;
}

/** Test helper: lets a freshly truncated database be seeded again. */
export function _resetSeedForTests() {
  seeded = false;
}
