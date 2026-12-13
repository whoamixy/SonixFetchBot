import { describe, expect, it } from "vitest";
import { addPremiumDays, availableQualities, checkDownloadAllowed, effectivePlanKey, formatDuration, progressBar, resolveQuality } from "@/lib/quality";

describe("resolveQuality – never advertises more than the source provides", () => {
  const ff = { ffmpeg: true };
  it("original request keeps the original", () => expect(resolveQuality("original", { planMaxBitrate: 0, ...ff }).targetBitrate).toBeNull());
  it("does not upscale: 320 requested from a 128 kbps source stays original", () => {
    const r = resolveQuality("320", { planMaxBitrate: 0, sourceBitrateKbps: 128, ...ff });
    expect(r.targetBitrate).toBeNull();
    expect(r.label).toContain("128");
  });
  it("transcodes down when allowed", () => expect(resolveQuality("128", { planMaxBitrate: 0, sourceBitrateKbps: 320, ...ff }).targetBitrate).toBe(128));
  it("plan cap applies to 'original' on unknown-bitrate sources", () => expect(resolveQuality("original", { planMaxBitrate: 192, sourceBitrateKbps: 320, ...ff }).targetBitrate).toBe(192));
  it("falls back to original without ffmpeg and says so", () => {
    const r = resolveQuality("128", { planMaxBitrate: 0, sourceBitrateKbps: 320, ffmpeg: false });
    expect(r.targetBitrate).toBeNull();
    expect(r.note).toBeTruthy();
  });
  it("availableQualities hides options above plan/source", () => {
    const v = availableQualities({ planMaxBitrate: 192, sourceBitrateKbps: 256, ffmpeg: true }).map((q) => q.value);
    expect(v).toEqual(["original", "192", "128"]);
    expect(availableQualities({ planMaxBitrate: 0, ffmpeg: false })).toHaveLength(1);
  });
});

describe("download limits", () => {
  const base = { userStatus: "active", dailyLimit: 5, usedToday: 0, activeJobs: 0, concurrentLimit: 1, trackDownloadable: true };
  it("allows within limits", () => expect(checkDownloadAllowed(base).ok).toBe(true));
  it("denies restricted users", () => expect(checkDownloadAllowed({ ...base, userStatus: "restricted" })).toMatchObject({ ok: false, code: "restricted" }));
  it("denies non-downloadable tracks", () => expect(checkDownloadAllowed({ ...base, trackDownloadable: false })).toMatchObject({ ok: false, code: "not_downloadable" }));
  it("enforces the daily limit", () => expect(checkDownloadAllowed({ ...base, usedToday: 5 })).toMatchObject({ ok: false, code: "daily_limit" }));
  it("enforces concurrency", () => expect(checkDownloadAllowed({ ...base, activeJobs: 1 })).toMatchObject({ ok: false, code: "busy" }));
});

describe("subscription helpers", () => {
  const now = new Date("2025-01-01T00:00:00Z");
  it("premium is effective only before expiry", () => {
    expect(effectivePlanKey({ plan: "premium", premiumUntil: new Date("2025-02-01") }, now)).toBe("premium");
    expect(effectivePlanKey({ plan: "premium", premiumUntil: new Date("2024-12-31") }, now)).toBe("free");
    expect(effectivePlanKey({ plan: "free", premiumUntil: new Date("2025-02-01") }, now)).toBe("free");
    expect(effectivePlanKey({ plan: "premium", premiumUntil: null }, now)).toBe("free");
  });
  it("extending stacks on top of remaining time", () => {
    expect(addPremiumDays(new Date("2025-01-11T00:00:00Z"), 30, now).toISOString()).toBe("2025-02-10T00:00:00.000Z");
    expect(addPremiumDays(new Date("2024-01-01"), 30, now).toISOString()).toBe("2025-01-31T00:00:00.000Z");
    expect(addPremiumDays(null, 1, now).toISOString()).toBe("2025-01-02T00:00:00.000Z");
  });
  it("formatters", () => {
    expect(formatDuration(125)).toBe("2:05");
    expect(formatDuration(null)).toBe("–");
    expect(progressBar(50)).toContain("50%");
  });
});
