export class HttpError extends Error {
  constructor(public status: number, message?: string) {
    super(message ?? `HTTP ${status}`);
  }
}

const UA = "TelegramMusicPlatform/1.0 (+open-licensed music downloader)";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface FetchOpts {
  timeoutMs?: number;
  retries?: number;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

/** fetch with timeout + exponential backoff retries on network errors, 429 and 5xx. */
export async function fetchWithRetry(url: string, opts: FetchOpts = {}): Promise<Response> {
  const retries = opts.retries ?? 2;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error("Request timed out")), opts.timeoutMs ?? 8000);
    const onAbort = () => ctrl.abort(opts.signal?.reason);
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json", ...opts.headers }, signal: ctrl.signal });
      if (res.status >= 500 || res.status === 429) throw new HttpError(res.status);
      return res;
    } catch (e) {
      lastErr = e;
      if (opts.signal?.aborted) throw e;
      if (e instanceof HttpError && e.status < 500 && e.status !== 429) throw e;
      if (attempt < retries) await sleep(300 * 2 ** attempt);
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Request failed");
}

export async function fetchJson<T = unknown>(url: string, opts: FetchOpts = {}): Promise<T> {
  const res = await fetchWithRetry(url, opts);
  if (!res.ok) throw new HttpError(res.status);
  return (await res.json()) as T;
}

export { sleep };
