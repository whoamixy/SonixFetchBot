import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Integration suite for sandboxes without a Postgres server: runs the SAME tests
 * against an in-process PGlite (WASM Postgres) instance aliased over "@/db".
 *
 * Usage: npm run test:integration
 * CI with a real Postgres: npm run test:full (vitest.config.mts)
 */
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@\/db$/, replacement: fileURLToPath(new URL("./tests/pglite-db.ts", import.meta.url)) },
      { find: /^@\//, replacement: fileURLToPath(new URL("./src/", import.meta.url)) + "/" },
      { find: /^@$/, replacement: fileURLToPath(new URL("./src", import.meta.url)) },
    ],
  },
  test: {
    environment: "node",
    setupFiles: ["tests/setup.ts", "tests/pglite-setup.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    env: { DATABASE_URL: "pglite://local", APP_URL: "https://example.test" },
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/unit/**"], // unit tests run with the default config
  },
});
