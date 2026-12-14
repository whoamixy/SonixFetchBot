import { describe, expect, it } from "vitest";
import { footerLine, stepLine } from "@/bot/handlers";
import type { Track } from "@/db/schema";

const base = (): Track =>
  ({
    id: 1, externalId: "jd-1", provider: "jamendo", title: "Sunset Drift", artist: "Lo-Fi Collective", album: "lofi sunset",
    durationSec: 243, sourceQuality: "320 kbps", artworkUrl: null, previewUrl: null, telegramFileId: null,
    sourceUrl: "https://jamendo.com/x", sourceLicenseUrl: null, downloadable: true, canPlay: true,
    license: "CC BY", licenseUrl: null, fileHash: null, filePath: null, fileFormat: null, fileSize: null,
    fileBitrate: null, archived: false, archivedAt: null, downloadCount: 3, hidden: false, lastAccessedAt: null,
    createdAt: new Date(), updatedAt: new Date(),
  }) as Track;

describe("stepLine — the step-by-step search item", () => {
  it("numbers every step and bolds the title", () => {
    const line = stepLine(base(), 1);
    expect(line).toContain("<b>1.</b>");
    expect(line).toContain("<b>Sunset Drift</b>");
    expect(line).toContain("Lo-Fi Collective");
  });

  it("shows artist and duration, with no source/uploader spam", () => {
    const line = stepLine(base(), 1);
    expect(line).toContain("4:03");
    expect(line).not.toContain("jamendo");
    expect(line).not.toContain("320 kbps");
    expect(line).not.toContain("lofi sunset");
    expect(line).not.toContain("downloadable");
    expect(line).not.toContain("listen only");
  });

  it("truncates a long title with an ellipsis", () => {
    const t = { ...base(), title: "A Really Really Long Song Title That Overflows The Limited Cell Space Here" } as Track;
    const line = stepLine(t, 2);
    expect(line).toContain("…");
    const titlePart = line.split("\n")[0];
    expect(titlePart.length).toBeLessThan(80);
  });

  it("escapes HTML in titles/artists", () => {
    const line = stepLine({ ...base(), title: "<script>alert(1)</script>" } as Track, 1);
    expect(line).not.toContain("<script>");
    expect(line).toContain("&lt;script&gt;");
  });
});

describe("footerLine — search footer", () => {
  it("shows an album footer when every visible track shares an album", () => {
    const list = [
      { ...base(), id: 1, title: "A" } as Track,
      { ...base(), id: 2, title: "B", durationSec: 100 } as Track,
    ];
    const out = footerLine(list, 2, 0, 1, "lofi");
    expect(out).toContain("Album — lofi sunset");
    expect(out).toContain("Lo-Fi Collective");
    expect(out).toContain("2 tracks");
  });

  it("returns empty (no sources, no paging info) when albums differ", () => {
    const list = [
      { ...base(), id: 1 } as Track,
      { ...base(), id: 2, album: "other", artist: "Other Artist", provider: "audius" } as Track,
    ];
    const out = footerLine(list, 7, 0, 2, "lofi");
    expect(out).not.toContain("Page");
    expect(out).not.toContain("results");
    expect(out).not.toContain("jamendo");
    expect(out).not.toContain("audius");
  });

  it("shows the 🔈 Preview note only when every track on the page is listen-only", () => {
    const listenOnly = [
      { ...base(), id: 1, downloadable: false } as Track,
      { ...base(), id: 2, downloadable: false } as Track,
    ];
    const out = footerLine(listenOnly, 2, 0, 1, "lofi");
    expect(out).toContain("🔈 Preview");
    const mixed = [
      { ...base(), id: 1, downloadable: true } as Track,
      { ...base(), id: 2, downloadable: false } as Track,
    ];
    expect(footerLine(mixed, 2, 0, 1, "lofi")).not.toContain("🔈 Preview");
  });
});
