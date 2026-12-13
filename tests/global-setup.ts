import path from "node:path";
import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";

/** Creates a fresh, migrated `app_test` database so tests are isolated from real data. */
export default async function setup() {
  const derived = new URL(process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5432/app_db");
  derived.pathname = "/app_test";
  const testUrl = new URL(process.env.TEST_DATABASE_URL ?? derived.toString());
  const dbName = testUrl.pathname.slice(1);
  if (!/^[a-z0-9_]+$/i.test(dbName)) throw new Error("Unsafe test database name");
  const adminUrl = new URL(testUrl.toString());
  adminUrl.pathname = "/postgres";
  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  const exists = await admin.query("select 1 from pg_database where datname = $1", [dbName]);
  if (!exists.rowCount) await admin.query(`create database ${dbName}`);
  await admin.end();

  const c = new Client({ connectionString: testUrl.toString() });
  await c.connect();
  await c.query("drop schema if exists public cascade; create schema public; drop schema if exists drizzle cascade;");
  await migrate(drizzle(c), { migrationsFolder: path.resolve(__dirname, "../drizzle") });
  await c.end();
}
