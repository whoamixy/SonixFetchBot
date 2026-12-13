// Applies SQL migrations from ./drizzle. Safe to run on every start (idempotent, advisory-locked).
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("[migrate] DATABASE_URL is required");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: url, max: 1 });
const client = await pool.connect();
try {
  // Several services may boot at once on Railway; only one may migrate.
  await client.query("select pg_advisory_lock(727274)");
  await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
  console.log("[migrate] database is up to date");
} catch (e) {
  if (e && (e.code === "42P07" || e.cause?.code === "42P07")) {
    console.warn("[migrate] tables already exist (schema was created another way, e.g. drizzle-kit push) – skipping");
  } else {
    console.error("[migrate] failed:", e?.message ?? e);
    process.exitCode = 1;
  }
} finally {
  await client.query("select pg_advisory_unlock(727274)").catch(() => undefined);
  client.release();
  await pool.end();
}
