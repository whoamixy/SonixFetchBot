"use client";

/* -------------------------------------------------- adm (admin API client) */

export class ApiError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export async function adm<T = any>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const res = await fetch(`/api/admin/${path}`, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    credentials: "same-origin",
    headers: opts.body !== undefined ? { "content-type": "application/json" } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status);
  return data as T;
}

/* -------------------------------------------------- formatting helpers */

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export const fmtDate = (s: unknown): string => {
  if (!s) return "—";
  const d = new Date(s as string);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
};

export const fmtDateShort = (s: unknown): string => {
  if (!s) return "—";
  const d = new Date(s as string);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

export const fmtBytes = (n: number | null | undefined): string => {
  if (n === null || n === undefined || !isFinite(n)) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
};

export const fmtAge = (s: unknown): string => {
  if (!s) return "never";
  const t = new Date(s as string).getTime();
  if (isNaN(t)) return "never";
  const d = Date.now() - t;
  if (d < 60_000) return "just now";
  if (d < 3600_000) return `${Math.floor(d / 60_000)}m ago`;
  if (d < 86400_000) return `${Math.floor(d / 3600_000)}h ago`;
  if (d < 30 * 86400_000) return `${Math.floor(d / 86400_000)}d ago`;
  return fmtDateShort(s);
};

export const fmtStars = (n: number | null | undefined): string => (n === null || n === undefined ? "—" : `${n} Stars`);

export const num = (n: unknown): number => (typeof n === "number" && isFinite(n) ? n : 0);

/** Debounce for search inputs. */
export const debounce = (fn: (...a: any[]) => void, ms = 250) => {
  let t: ReturnType<typeof setTimeout> | undefined;
  return (...a: any[]) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
};

/** Live admin roles (from src/server/admin-routes.ts PERMS). */
export const PERMS: Record<string, string[]> = {
  superadmin: ["*"],
  admin: ["read", "write", "users:write", "refund", "broadcast"],
  support: ["read", "users:write"],
};

export const can = (role: string | null | undefined, perm: string): boolean =>
  !!role && (PERMS[role]?.includes("*") || PERMS[role]?.includes(perm) || false);

export interface Me {
  id: number;
  username: string;
  role: string;
}

export interface AuthSession {
  admin: Me | null;
  needsSetup: boolean;
}

export const roleBadge = (role: string): "superadmin" | "admin" | "support" =>
  role === "superadmin" ? "superadmin" : role === "admin" ? "admin" : "support";
