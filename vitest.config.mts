import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import "dotenv/config";

/** Tests run against a dedicated `app_test` database (created + migrated in globalSetup) – never the dev/prod DB. */
const base = process.env.TEST_DATABASE_URL ?? (() => {
  const u = new URL(process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5432/app_db");
  u.pathname = "/app_test";
  return u.toString();
})();

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    globalSetup: ["tests/global-setup.ts"],
    setupFiles: ["tests/setup.ts"],
    fileParallelism: false, // tests share one isolated database
    testTimeout: 30_000,
    env: { DATABASE_URL: base, TEST_DATABASE_URL: base },
    include: ["tests/**/*.test.ts"],
  },
});
