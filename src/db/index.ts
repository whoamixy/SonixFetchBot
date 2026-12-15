import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

/**
 * Database access is LAZY: importing this module never throws and never creates a
 * connection. The pool is created on first use (first query), which keeps boot and
 * health checks alive even when DATABASE_URL is absent or the server is briefly
 * unreachable — the health endpoint reports the problem instead of crashing.
 */
const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
};

/** Env values often arrive with stray whitespace/newlines or wrapping quotes when pasted into a dashboard — same treatment as the rest of config. */
function normalizeDatabaseUrl(v: string | undefined): string {
  if (!v) return "";
  const s = v.trim();
  const m = s.match(/^(["'`])([\s\S]*)\1$/);
  if (m) return m[2].trim();
  return s;
}

function getPool(): Pool {
  if (globalForDb.__arenaNextJsPostgresqlPool) return globalForDb.__arenaNextJsPostgresqlPool;
  const databaseUrl = normalizeDatabaseUrl(process.env.DATABASE_URL);
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  const pool = new Pool({ connectionString: databaseUrl });
  pool.on("error", () => undefined); // idle-client errors are logged by callers; never crash the process
  globalForDb.__arenaNextJsPostgresqlPool = pool;
  return pool;
}

let cachedDb: unknown = null;

function getDb(): Record<string | symbol, unknown> {
  if (!cachedDb) cachedDb = drizzle(getPool()) as unknown;
  return cachedDb as Record<string | symbol, unknown>;
}

export const db = new Proxy({} as Record<string | symbol, unknown>, {
  get(_target, prop) {
    const real = getDb();
    const v = real[prop];
    return typeof v === "function" ? (v as Function).bind(real) : v;
  },
}) as unknown as NodePgDatabase<Record<string, unknown>>;

/** Close the connection pool; used by graceful shutdown. Idempotent. */
export async function closeDb(): Promise<void> {
  const pool = globalForDb.__arenaNextJsPostgresqlPool;
  if (!pool) return;
  globalForDb.__arenaNextJsPostgresqlPool = undefined;
  cachedDb = null;
  try {
    await pool.end();
  } catch (e) {
    /* ignore */
  }
}
