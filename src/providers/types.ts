/**
 * Provider adapter contract. Capabilities are deliberately separate:
 * a provider that can search does NOT automatically allow downloading.
 */
export interface ProviderCapabilities {
  search: boolean;
  metadata: boolean;
  artwork: boolean;
  preview: boolean;
  fullAudio: boolean;
  download: boolean;
}

export interface ProviderTrack {
  provider: string;
  externalId: string;
  title: string;
  artist: string;
  album?: string | null;
  durationSec?: number | null;
  artworkUrl?: string | null;
  sourceUrl?: string | null;
  previewUrl?: string | null;
  /** true only if the source + license explicitly allow downloading */
  downloadable: boolean;
  license?: string | null;
  licenseUrl?: string | null;
  /** Honest description of the source quality, e.g. "MP3 (VBR)". Never a guess of kbps. */
  sourceQuality?: string | null;
}

export interface DownloadAuthorization {
  url: string;
  format?: string;
  license?: string | null;
  licenseUrl?: string | null;
}

export interface CallOpts {
  limit?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export class NotAuthorizedError extends Error {
  constructor(message = "Download is not authorised for this track") {
    super(message);
    this.name = "NotAuthorizedError";
  }
}

export interface MusicProvider {
  key: string;
  name: string;
  description: string;
  capabilities: ProviderCapabilities;
  /** Credentials/config needed? Only env presence is checked, never exposed. */
  isConfigured(): boolean;
  configHint?: string;
  search(query: string, opts?: CallOpts): Promise<ProviderTrack[]>;
  getTrack(externalId: string, opts?: CallOpts): Promise<ProviderTrack | null>;
  /** Throws NotAuthorizedError when the track must not be downloaded. */
  resolveDownload(externalId: string, opts?: CallOpts): Promise<DownloadAuthorization>;
}
