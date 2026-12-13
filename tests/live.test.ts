/**
 * Opt-in smoke tests against the REAL public provider APIs.  Run with:  LIVE_TESTS=1 npx vitest run tests/live.test.ts
 * Skipped by default so the normal suite stays deterministic and offline-safe.
 */
import { describe, expect, it } from "vitest";
import { audius } from "@/providers/audius";
import { internetarchive } from "@/providers/internetarchive";
import { jamendo } from "@/providers/jamendo";

const live = process.env.LIVE_TESTS === "1" ? describe : describe.skip;

live("live provider smoke tests", () => {
  it("Internet Archive: searches CC/public-domain audio and resolves a download URL", async () => {
    const res = await internetarchive.search("jazz", { limit: 5 });
    console.log("IA results:", res.length, res[0]?.title, res[0]?.license);
    expect(res.length).toBeGreaterThan(0);
    expect(res.every((t) => t.downloadable && t.licenseUrl)).toBe(true);
    let resolved = 0;
    for (const t of res.slice(0, 3)) {
      try {
        const auth = await internetarchive.resolveDownload(t.externalId);
        const head = await fetch(auth.url, { method: "HEAD", redirect: "follow" });
        console.log("IA download", t.externalId, head.status, head.headers.get("content-type"), head.headers.get("content-length"));
        if (head.ok) resolved++;
      } catch (e) {
        console.log("IA resolve failed", t.externalId, String(e));
      }
    }
    expect(resolved).toBeGreaterThan(0);
  });

  it("Audius: searches and reports download permission honestly", async () => {
    const res = await audius.search("lofi", { limit: 10 });
    console.log("Audius results:", res.length, "downloadable:", res.filter((t) => t.downloadable).length, "streamable:", res.filter((t) => t.previewUrl).length);
    expect(res.length).toBeGreaterThan(0);
  });

  it("Jamendo: only when JAMENDO_CLIENT_ID is configured", async () => {
    if (!process.env.JAMENDO_REAL_CLIENT_ID) return;
    process.env.JAMENDO_CLIENT_ID = process.env.JAMENDO_REAL_CLIENT_ID;
    const res = await jamendo.search("piano", { limit: 3 });
    expect(res.length).toBeGreaterThan(0);
  });
});
