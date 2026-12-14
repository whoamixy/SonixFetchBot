import { afterEach, describe, expect, it, vi } from "vitest";
import {
  parseInput,
  fetchLinkMetadata,
  buildLinkQuery,
  normalizeQuery,
  dedupeKey,
  resolveExternalLink,
} from "@/lib/link-bypass";
import { assertFileUrlAllowed, isPrivateHost } from "@/lib/security";

afterEach(() => vi.unstubAllGlobals());

describe("parseInput: universal links, never a kind: unsupported-link", () => {
  it("classifies external links as links with platform null", () => {
    const r = parseInput("https://www.youtube.com/watch?v=abc123");
    expect(r.kind).toBe("link");
    expect(r.platform).toBeFalsy();
    expect(r.url).toContain("youtube.com");
  });
  it("keeps known platforms with their external id", () => {
    const jam = parseInput("https://jamendo.com/track/12345");
    expect(jam.kind).toBe("link");
    expect(jam.platform).toBe("jamendo");
    expect(jam.externalId).toBe("12345");
    const ar = parseInput("https://archive.org/details/some-item-123");
    expect(ar.platform).toBe("internetarchive");
    expect(ar.externalId).toBe("some-item-123");
  });
  it("treats plain text as a query", () => {
    expect(parseInput("lofi piano").kind).toBe("query");
  });
  it("treats an unparseable URL as query (never throws)", () => {
    expect(parseInput("http://[::1").kind).toBe("query");
  });
  it("treats an over-long link as a query", () => {
    const long = "https://example.com/" + "a".repeat(3000);
    expect(parseInput(long).kind).toBe("query");
  });
});

describe("normalizeQuery / dedupeKey", () => {
  it("collapses whitespace and caps length", () => {
    expect(normalizeQuery("  hello   world  ", 100)).toBe("hello world");
    expect(normalizeQuery("x".repeat(300), 100)).toHaveLength(100);
  });
  it("dedupes case/punctuation-insensitively", () => {
    expect(dedupeKey("Hello!", "World")).toBe(dedupeKey("hello", "world"));
  });
});

describe("SSRF guard (never fetches private hosts)", () => {
  it("flags private/loopback/internal hosts", () => {
    expect(isPrivateHost("127.0.0.1")).toBe(true);
    expect(isPrivateHost("10.0.0.5")).toBe(true);
    expect(isPrivateHost("192.168.1.1")).toBe(true);
    expect(isPrivateHost("169.254.169.254")).toBe(true);
    expect(isPrivateHost("localhost")).toBe(true);
    expect(isPrivateHost("metadata.google.internal")).toBe(true);
    expect(isPrivateHost("[::1]")).toBe(true);
    expect(isPrivateHost("example.com")).toBe(false);
  });
  it("rejects non-http schemes and credential URLs", () => {
    expect(() => assertFileUrlAllowed("file:///etc/passwd")).toThrow();
    expect(() => assertFileUrlAllowed("https://user:pass@example.com/x")).toThrow();
    expect(assertFileUrlAllowed("https://example.com/x")).toBeTruthy();
  });
});

describe("fetchLinkMetadata: real HTML, no secrets", () => {
  const GOOD_HTML = `<html><head>
    <meta property="og:title" content="Never Gonna Give You Up" />
    <meta property="music:artist" content="Rick Astley" />
    <title>ignored</title>
    </head><body><p>ok</p></body></html><!-- padding -->` + "x".repeat(600);

  function fakeFetch(html: string, status = 200, contentType = "text/html") {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(html, { status, headers: { "content-type": contentType } })));
  }

  it("extracts og:title + music:artist", async () => {
    fakeFetch(GOOD_HTML);
    const meta = await fetchLinkMetadata("https://example.test/track");
    expect(meta?.title).toBe("Never Gonna Give You Up");
    expect(meta?.artist).toBe("Rick Astley");
  });
  it("never fetches private hosts (uses the shared SSRF guard)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SSRF_ALLOW_PRIVATE", "");
    try {
      const spy = vi.fn();
      vi.stubGlobal("fetch", spy);
      const meta = await fetchLinkMetadata("http://127.0.0.1:9/");
      expect(meta).toBeNull();
      expect(spy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("returns null on HTTP error and non-HTML", async () => {
    fakeFetch("<html><body>x</body></html>" + "y".repeat(200), 500);
    expect(await fetchLinkMetadata("https://example.test/err")).toBeNull();
    fakeFetch("plain text", 200, "text/plain");
    expect(await fetchLinkMetadata("https://example.test/plain")).toBeNull();
  });
  it("returns null when the body is empty/too small", async () => {
    fakeFetch("<html></html>", 200);
    expect(await fetchLinkMetadata("https://example.test/tiny")).toBeNull();
  });
});

describe("buildLinkQuery", () => {
  it("joins title+artist+album, capped at 100 chars", () => {
    expect(buildLinkQuery({ title: "T", artist: "A", album: "B", source: "og:title" })).toBe("T A B");
    expect(buildLinkQuery({ title: "x".repeat(200), artist: "A", source: "og:title" }).length).toBeLessThanOrEqual(100);
  });
});

describe("resolveExternalLink: never rejects, degrades honestly", () => {
  it("plain text falls back to the query path", async () => {
    const o = await resolveExternalLink("hello world");
    expect(o.kind).toBe("query");
    expect(o.query).toBe("hello world");
  });
  it("external link with fetch failure degrades to a URL-slug query", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 500 })));
    const o = await resolveExternalLink("https://www.example.com/music/never-gonna-give-you-up-live-2024");
    expect(o.kind).toBe("search");
    expect(o.degraded).toBe(true);
    expect(o.query).toContain("never");
  });
  it("external link with good metadata goes to metadata-search", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      '<html><head><meta property="og:title" content="Good Song" /><meta property="music:artist" content="Good Artist" /></head><body><p>x</p></body></html>' + "y".repeat(500),
      {
        status: 200,
        headers: { "content-type": "text/html" },
      },
    )));
    const o = await resolveExternalLink("https://example.test/anything");
    expect(o.kind).toBe("search");
    expect(o.meta?.title).toBe("Good Song");
    expect(o.query).toContain("Good Song");
  });
});
