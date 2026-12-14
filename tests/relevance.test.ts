import { describe, expect, it } from "vitest";
import { containsBengali, detectQueryLanguage, normalizeTrackText, rankByRelevance, scoreTrack } from "@/lib/relevance";

describe("detectQueryLanguage", () => {
  it("detects Bengali script", () => {
    expect(detectQueryLanguage("আমি আবার চলো")).toBe("bengali");
    expect(detectQueryLanguage("নির্ঘুম")).toBe("bengali");
  });
  it("detects Banglish (romanised Bengali)", () => {
    expect(detectQueryLanguage("ami tumi")).toBe("banglish");
    expect(detectQueryLanguage("amar nai")).toBe("banglish");
    expect(detectQueryLanguage("koto ekhon kono bairagi")).toBe("banglish");
  });
  it("detects Latin", () => {
    expect(detectQueryLanguage("highway")).toBe("latin");
    expect(detectQueryLanguage("midnight rain")).toBe("latin");
    expect(detectQueryLanguage("")).toBe("latin");
  });
});

describe("normalizeTrackText", () => {
  it("collapses whitespace, lowercases and strips diacritics", () => {
    expect(normalizeTrackText("  Le Ne  Böhmishe ")).toBe("le ne bohmishe");
    expect(normalizeTrackText("  lower–case!!  ")).toBe("lower case");
  });
});

describe("containsBengali", () => {
  it("flags Bengali-script text", () => {
    expect(containsBengali("নির্ঘুম")).toBe(true);
    expect(containsBengali("Highway")).toBe(false);
  });
});

describe("scoreTrack — Bengali vs English", () => {
  it("ranks a Bengali track first for a Bengali query even if unpopular", () => {
    const bengaliTrack = scoreTrack("আমি আবার চলো", { title: "আমি আবার চলো", artist: "X" });
    const englishTrack = scoreTrack("আমি আবার চলো", { title: "Highway", artist: "Y", downloadCount: 5000 });
    expect(bengaliTrack).toBeGreaterThan(englishTrack);
  });

  it("ranks a Bengali track first for a Banglish query", () => {
    const bengaliTrack = scoreTrack("ami tumi", { title: "আমি তোমার", artist: "X" });
    const englishTrack = scoreTrack("ami tumi", { title: "Highway", artist: "Y", downloadCount: 5000 });
    expect(bengaliTrack).toBeGreaterThan(englishTrack);
  });

  it("ranks an exact English title over a popular unrelated track", () => {
    const exact = scoreTrack("midnight", { title: "Midnight", artist: "Y" });
    const popularEnglish = scoreTrack("midnight", { title: "Some Very Popular Hit", artist: "Z", downloadCount: 10_000 });
    expect(exact).toBeGreaterThan(popularEnglish);
  });

  it("gives fuzzy matches more credit than random popular tracks", () => {
    const typo = scoreTrack("midnite", { title: "Midnight", artist: "Y" });
    const unrelated = scoreTrack("midnite", { title: "Another Song", artist: "Z", downloadCount: 20_000 });
    expect(typo).toBeGreaterThan(unrelated);
  });
});

describe("rankByRelevance", () => {
  it("orders exact matches before popularity", () => {
    const items = [
      { title: "Very Popular Bengali Song", artist: "A", downloadCount: 9_000 }, // no exact match
      { title: "নির্ঘুম", artist: "Artist", downloadCount: 10 }, // exact Bengali match
      { title: "Midnight", artist: "B", downloadCount: 500 }, // exact latin match for "midnight"
    ];
    const ranked = rankByRelevance("নির্ঘুম", items, (t) => ({ title: t.title, artist: t.artist, downloadCount: t.downloadCount }));
    expect(ranked[0].title).toBe("নির্ঘুম");
  });
});
