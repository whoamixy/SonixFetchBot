import { afterEach, describe, expect, it, vi } from "vitest";
import { audius, mapAudius } from "@/providers/audius";
import { internetarchive, mapIa, pickAudioFile, sanitizeQuery } from "@/providers/internetarchive";
import { jamendo, licenseFromUrl, mapJamendo } from "@/providers/jamendo";
import { NotAuthorizedError } from "@/providers/types";

const mockFetch = (body: unknown, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })));
afterEach(() => vi.unstubAllGlobals());

describe("Jamendo adapter", () => {
  const raw = { id: 7, name: "Song", artist_name: "Band", album_name: "LP", duration: 200, image: "https://img/x.jpg", audio: "https://stream", audiodownload: "https://dl", audiodownload_allowed: true, license_ccurl: "https://creativecommons.org/licenses/by-sa/3.0/" };
  it("maps metadata and license", () => {
    const t = mapJamendo(raw);
    expect(t).toMatchObject({ provider: "jamendo", externalId: "7", title: "Song", downloadable: true, license: "CC BY-SA 3.0" });
  });
  it("is NOT downloadable when the artist disallows it or no license is present", () => {
    expect(mapJamendo({ ...raw, audiodownload_allowed: false }).downloadable).toBe(false);
    expect(mapJamendo({ ...raw, license_ccurl: undefined }).downloadable).toBe(false);
  });
  it("search() calls the API with the client id and maps results", async () => {
    mockFetch({ results: [raw] });
    const res = await jamendo.search("song", { limit: 3 });
    expect(res).toHaveLength(1);
    const url = String((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(url).toContain("client_id=test-client");
    expect(url).toContain("search=song");
  });
  it("resolveDownload refuses non-downloadable tracks", async () => {
    mockFetch({ results: [{ ...raw, audiodownload_allowed: false }] });
    await expect(jamendo.resolveDownload("7")).rejects.toBeInstanceOf(NotAuthorizedError);
  });
  it("resolveDownload returns the URL for allowed tracks", async () => {
    mockFetch({ results: [raw] });
    expect((await jamendo.resolveDownload("7")).url).toBe("https://dl");
  });
  it("license parser", () => {
    expect(licenseFromUrl("https://creativecommons.org/publicdomain/zero/1.0/")).toBe("CC ZERO");
    expect(licenseFromUrl("https://example.com")).toBe("Open license");
  });
});

describe("Audius adapter", () => {
  const raw = { id: "abc", title: "Beat", user: { name: "DJ" }, duration: 100, artwork: { "480x480": "https://a/480.jpg" }, permalink: "/dj/beat", is_streamable: true, is_downloadable: false };
  it("streams for preview but is not downloadable by default", () => {
    const t = mapAudius(raw);
    expect(t.downloadable).toBe(false);
    expect(t.previewUrl).toContain("/tracks/abc/stream");
  });
  it("only downloadable when the artist enabled it", () => expect(mapAudius({ ...raw, is_downloadable: true }).downloadable).toBe(true));
  it("resolveDownload is refused for non-downloadable tracks", async () => {
    mockFetch({ data: raw });
    await expect(audius.resolveDownload("abc")).rejects.toBeInstanceOf(NotAuthorizedError);
  });
  it("search maps results", async () => {
    mockFetch({ data: [raw] });
    expect((await audius.search("beat"))[0].artist).toBe("DJ");
  });
});

describe("Internet Archive adapter", () => {
  it("sanitises Lucene operators", () => expect(sanitizeQuery('foo AND (bar) "baz" *')).toBe("foo AND bar baz"));
  it("maps CC/public domain items as downloadable", () => {
    expect(mapIa({ identifier: "x", title: "T", creator: "C", licenseurl: "https://creativecommons.org/publicdomain/mark/1.0/" })).toMatchObject({ downloadable: true, license: "Public Domain" });
    expect(mapIa({ identifier: "x" }).downloadable).toBe(false);
  });
  it("picks the best audio file", () => {
    const f = pickAudioFile([{ name: "a.ogg", format: "Ogg Vorbis" }, { name: "a.mp3", format: "VBR MP3" }, { name: "a.jpg", format: "JPEG" }]);
    expect(f?.name).toBe("a.mp3");
    expect(pickAudioFile([{ name: "a.jpg", format: "JPEG" }])).toBeNull();
  });
  it("refuses download when the item has no open license", async () => {
    mockFetch({ metadata: { licenseurl: "" }, files: [{ name: "a.mp3", format: "VBR MP3" }] });
    await expect(internetarchive.resolveDownload("x")).rejects.toBeInstanceOf(NotAuthorizedError);
  });
  it("builds a safe download URL", async () => {
    mockFetch({ metadata: { licenseurl: "https://creativecommons.org/licenses/by/4.0/" }, files: [{ name: "dir/a b.mp3", format: "VBR MP3" }] });
    expect((await internetarchive.resolveDownload("item")).url).toBe("https://archive.org/download/item/dir/a%20b.mp3");
  });
});
