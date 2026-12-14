import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    // Pure unit tests only — no Postgres needed (tests/unit + selected smoke tests).
    include: ["tests/unit/**/*.test.ts", "tests/quality.test.ts", "tests/relevance.test.ts", "tests/security.test.ts"],
  },
});
