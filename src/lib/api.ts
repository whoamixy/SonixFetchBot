/** Tiny API toolkit: JSON helpers, validation, and a pattern router used by catch-all route handlers. */

export class ApiError extends Error {
  constructor(public status: number, message: string, public code = "error") {
    super(message);
  }
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

export async function readJson(req: Request, maxBytes = 100_000): Promise<Record<string, unknown>> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > maxBytes) throw new ApiError(413, "Request body too large", "too_large");
  const text = await req.text();
  if (text.length > maxBytes) throw new ApiError(413, "Request body too large", "too_large");
  if (!text) return {};
  try {
    const v = JSON.parse(text);
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw new ApiError(400, "Invalid JSON body", "bad_json");
  }
}

export const v = {
  str(x: unknown, name: string, opts: { min?: number; max?: number; optional?: boolean } = {}): string {
    if (x === undefined || x === null || x === "") {
      if (opts.optional) return "";
      throw new ApiError(400, `${name} is required`, "validation");
    }
    if (typeof x !== "string") throw new ApiError(400, `${name} must be a string`, "validation");
    const s = x.trim();
    if (s.length < (opts.min ?? 0)) throw new ApiError(400, `${name} is too short`, "validation");
    if (s.length > (opts.max ?? 500)) throw new ApiError(400, `${name} is too long`, "validation");
    return s;
  },
  int(x: unknown, name: string, opts: { min?: number; max?: number } = {}): number {
    const n = typeof x === "string" && x.trim() !== "" ? Number(x) : x;
    if (typeof n !== "number" || !Number.isInteger(n)) throw new ApiError(400, `${name} must be an integer`, "validation");
    if (n < (opts.min ?? -2147483648) || n > (opts.max ?? 2147483647)) throw new ApiError(400, `${name} is out of range`, "validation");
    return n;
  },
  oneOf<T extends string>(x: unknown, name: string, allowed: readonly T[]): T {
    if (typeof x !== "string" || !(allowed as readonly string[]).includes(x)) throw new ApiError(400, `${name} must be one of: ${allowed.join(", ")}`, "validation");
    return x as T;
  },
};

export interface Ctx {
  req: Request;
  url: URL;
  params: Record<string, string>;
  body: () => Promise<Record<string, unknown>>;
}

export type Handler<A> = (ctx: Ctx, auth: A) => Promise<unknown>;
export interface RouteDef<A> {
  method: string;
  pattern: string;
  handler: Handler<A>;
  public?: boolean;
  perm?: string;
}

export function matchPattern(pattern: string, segments: string[]): Record<string, string> | null {
  const parts = pattern.split("/").filter(Boolean);
  if (parts.length !== segments.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].startsWith(":")) params[parts[i].slice(1)] = decodeURIComponent(segments[i]);
    else if (parts[i] !== segments[i]) return null;
  }
  return params;
}

/** Dispatches a request to the matching route; unknown routes → 404; thrown ApiErrors → JSON errors. */
export async function dispatch<A>(
  routes: RouteDef<A>[],
  req: Request,
  segments: string[],
  authenticate: (req: Request, route: RouteDef<A>) => Promise<A>,
  onError?: (e: unknown) => void,
): Promise<Response> {
  try {
    let pathMatched = false;
    for (const r of routes) {
      const params = matchPattern(r.pattern, segments);
      if (!params) continue;
      pathMatched = true;
      if (r.method !== req.method) continue;
      const auth = await authenticate(req, r);
      const url = new URL(req.url);
      let cached: Record<string, unknown> | null = null;
      const ctx: Ctx = {
        req,
        url,
        params,
        body: async () => (cached ??= await readJson(req)),
      };
      const out = await r.handler(ctx, auth);
      return out instanceof Response ? out : json(out ?? { ok: true });
    }
    return json({ error: pathMatched ? "Method not allowed" : "Not found" }, pathMatched ? 405 : 404);
  } catch (e) {
    if (e instanceof ApiError) return json({ error: e.message, code: e.code }, e.status);
    onError?.(e);
    return json({ error: "Internal server error" }, 500);
  }
}
