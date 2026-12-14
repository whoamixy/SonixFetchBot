/**
 * Test-only PGlite database (WASM Postgres — no external server needed).
 *
 * The full integration suite (tests/bot.test.ts, tests/api.test.ts, …) is meant
 * for a real Postgres, but this sandbox has no reachable server (no docker/apt/binaries).
 * This module is aliased over "@/db" when running the suite with
 * `vitest.integration.config.mts`, so the same drizzle queries run against a real
 * Postgres build inside the test process.
 *
 * Import-time side effects: none. Call `await initDb()` once before any query —
 * the matching vitest setupFile does this, so tests can `db.select()` freely.
 */
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";

let instance: PGlite | null = null;
let ready: Promise<unknown> | null = null;
let dbInstance: any = null;

async function getInstance() {
  if (!instance) instance = new PGlite();
  return instance;
}

export async function initDb() {
  if (ready) return ready;
  ready = (async () => {
    const client = await getInstance();
    dbInstance = drizzle(client);
    await migrate(dbInstance, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
    return dbInstance;
  })();
  return ready;
}

export async function closeDb() {
  const client = await getInstance();
  await client.close().catch(() => undefined);
  instance = null;
  ready = null;
  dbInstance = null;
}

export const db = new Proxy({} as any, {
  get(_target, prop) {
    if (prop === "then" || prop === "catch" || prop === "finally") return undefined; // never promise-like
    if (!dbInstance) throw new Error("initDb() was not called before first query — is the vitest setup running?");
    const v = dbInstance[prop];
    return typeof v === "function" ? v.bind(dbInstance) : v;
  },
});
