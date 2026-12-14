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

describe("stepLine — the step-by-step search card", () => {
  it("numbers every step and bolds the title", () => {
    const line = stepLine(base(), 1);
    expect(line).toContain("<b>1.</b>");
    expect(line).toContain("<b>Sunset Drift</b>");
    expect(line).toContain("Lo-Fi Collective");
  });

  it("shows album/duration/quality/provider with gaps", () => {
    const line = stepLine(base(), 1);
    expect(line).toContain("lofi sunset");
    expect(line).toContain("4:03");
    expect(line).toContain("320 kbps");
    expect(line).toContain("jamendo");
  });

  it("marks instant tracks", () => {
    const line = stepLine({ ...base(), fileHash: "abc" } as Track, 2);
    expect(line).toContain("⚡ instant");
  });

  it("marks non-downloadable tracks as listen-only", () => {
    const line = stepLine({ ...base(), downloadable: false } as Track, 3);
    expect(line).toContain("listen only");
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
    expect(out).toContain("jamendo");
  });

  it("falls back to page/source summary when albums differ", () => {
    const list = [
      { ...base(), id: 1 } as Track,
      { ...base(), id: 2, album: "other", artist: "Other Artist", provider: "audius" } as Track,
    ];
    const out = footerLine(list, 7, 0, 2, "lofi");
    expect(out).toContain("Page 1/2");
    expect(out).toContain("7 results");
    expect(out).toContain("jamendo");
    expect(out).toContain("audius");
  });
});
