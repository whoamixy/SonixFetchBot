import { httpFetch } from "@/lib/http";
import type { ProviderTrack } from "@/services/tracks";

interface IaDoc {
  identifier?: string;
  title?: string | string[];
  creator?: string | string[];
  mediatype?: string;
  licenseurl?: string;
}

interface IaSearchResponse {
  response?: {
    docs?: IaDoc[];
  };
}

interface IaFileItem {
  name?: string;
  format?: string;
  size?: string | number;
  length?: string | number;
  bitrate?: string | number;
}

interface IaMetadataResponse {
  metadata?: {
    title?: string | string[];
    creator?: string | string[];
    album?: string | string[];
    licenseurl?: string;
  };
  files?: IaFileItem[];
}

function firstStr(val: string | string[] | undefined): string {
  if (Array.isArray(val)) return String(val[0] ?? "").trim();
  return typeof val === "string" ? val.trim() : "";
}

function parseDurationSec(len: string | number | undefined): number | null {
  if (typeof len === "number" && Number.isFinite(len) && len > 0) return Math.round(len);
  if (typeof len !== "string") return null;
  const s = len.trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s));
  const parts = s.split(":").map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function parseBitrateKbps(br: string | number | undefined): number | null {
  if (typeof br === "number" && Number.isFinite(br) && br > 0) return Math.round(br);
  if (typeof br !== "string") return null;
  const n = Number(br.replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

function isAudioFileName(name: string): boolean {
  return /\.(mp3|flac|ogg|oga|opus|m4a|wav)$/i.test(name);
}

export async function searchInternetArchive(
  query: string,
  opts: { limit?: number; signal?: AbortSignal } = {},
): Promise<ProviderTrack[]> {
  const cleanQuery = query.replace(/\s+/g, " ").trim();
  if (!cleanQuery) return [];

  const limit = Math.max(1, Math.min(15, opts.limit ?? 6));
  const escaped = cleanQuery.replace(/["\\]/g, " ");
  const lucene = `(${escaped}) AND mediatype:(audio)`;

  const params = new URLSearchParams({
    q: lucene,
    fl: "identifier,title,creator,mediatype,licenseurl",
    rows: String(Math.min(limit, 8)),
    page: "1",
    output: "json",
  });

  const searchUrl = `https://archive.org/advancedsearch.php?${params.toString()}`;
  const res = await httpFetch(searchUrl, {
    signal: opts.signal,
    timeoutMs: 10_000,
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Internet Archive HTTP ${res.status}`);
  }

  const data = (await res.json().catch(() => null)) as IaSearchResponse | null;
  const docs = Array.isArray(data?.response?.docs) ? data.response.docs : [];
  const out: ProviderTrack[] = [];

  for (const doc of docs.slice(0, limit)) {
    const id = (doc.identifier ?? "").trim();
    if (!id) continue;

    try {
      const metaRes = await httpFetch(`https://archive.org/metadata/${encodeURIComponent(id)}`, {
        signal: opts.signal,
        timeoutMs: 8_000,
        headers: { Accept: "application/json" },
      });
      if (!metaRes.ok) continue;

      const meta = (await metaRes.json().catch(() => null)) as IaMetadataResponse | null;
      const files = Array.isArray(meta?.files) ? meta.files : [];
      const audioFile =
        files.find((f) => typeof f.name === "string" && /\.mp3$/i.test(f.name)) ??
        files.find((f) => typeof f.name === "string" && isAudioFileName(f.name));

      if (!audioFile?.name) continue;

      const fileName = audioFile.name.trim();
      const encodedFile = fileName
        .split("/")
        .map((seg) => encodeURIComponent(seg))
        .join("/");
      const streamUrl = `https://archive.org/download/${encodeURIComponent(id)}/${encodedFile}`;

      const itemTitle = firstStr(meta?.metadata?.title) || firstStr(doc.title) || fileName.replace(/\.[^.]+$/, "");
      const artist = firstStr(meta?.metadata?.creator) || firstStr(doc.creator) || "Internet Archive";
      const album = firstStr(meta?.metadata?.album) || null;
      const license = firstStr(meta?.metadata?.licenseurl) || (doc.licenseurl ?? "").trim() || "Archive Open Audio";
      const durationSec = parseDurationSec(audioFile.length);
      const fileBitrate = parseBitrateKbps(audioFile.bitrate) ?? (/\.flac$/i.test(fileName) ? 900 : 192);

      out.push({
        provider: "internetarchive",
        externalId: `${id}:${fileName}`,
        title: itemTitle,
        artist,
        album,
        durationSec,
        sourceQuality: /\.flac$/i.test(fileName) ? "FLAC" : "MP3",
        fileBitrate,
        downloadable: true,
        streamUrl,
        downloadUrl: streamUrl,
        sourceUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
        artworkUrl: `https://archive.org/services/img/${encodeURIComponent(id)}`,
        license,
      });
    } catch {
      // skip individual item errors so one bad identifier doesn't break search
    }
  }

  return out;
}
