import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");
const exists = (f: string) => fs.existsSync(path.join(root, f));

describe("deployment configuration", () => {
  it("ships Docker, compose and Railway configs", () => {
    for (const f of ["Dockerfile", "docker-compose.yml", "railway.json", ".env.example", ".gitignore", ".dockerignore", "scripts/migrate.mjs", "scripts/start.sh"]) expect(exists(f), f).toBe(true);
  });
  it("railway.json has a health check, restart policy and start command", () => {
    const r = JSON.parse(read("railway.json"));
    expect(r.deploy.healthcheckPath).toBe("/api/health");
    expect(r.deploy.restartPolicyType).toBe("ON_FAILURE");
    expect(r.deploy.startCommand).toContain("start.sh");
    expect(r.build.builder).toBe("DOCKERFILE");
  });
  it("Dockerfile installs ffmpeg, runs as non-root and migrates on start", () => {
    const d = read("Dockerfile");
    expect(d).toMatch(/ffmpeg/);
    expect(d).toMatch(/USER\s+node|USER\s+app/);
    expect(d).toMatch(/HEALTHCHECK/);
    expect(read("scripts/start.sh")).toContain("migrate.mjs");
  });
  it(".env.example documents every variable with placeholders only", () => {
    const e = read(".env.example");
    for (const k of ["DATABASE_URL", "TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET", "APP_URL", "SESSION_SECRET", "ADMIN_USERNAME", "ADMIN_PASSWORD", "ADMIN_TELEGRAM_IDS", "JAMENDO_CLIENT_ID", "STORAGE_DIR", "WORKER_ENABLED"]) expect(e).toContain(k);
    expect(e).not.toMatch(/\d{8,10}:[A-Za-z0-9_-]{30,}/); // real-looking bot token
  });
  it(".gitignore excludes secrets, storage and build output", () => {
    const g = read(".gitignore");
    for (const k of [".env", "node_modules", ".next", "storage"]) expect(g).toContain(k);
  });
  it("migrations exist for every table", () => {
    const sql = fs.readdirSync(path.join(root, "drizzle")).filter((f) => f.endsWith(".sql")).map((f) => read(`drizzle/${f}`)).join("\n");
    for (const t of ["users", "plans", "providers", "tracks", "downloads", "favorites", "payments", "settings", "broadcasts", "logs", "admin_users"]) expect(sql).toContain(`"${t}"`);
  });
  it("all required documentation exists and is non-trivial", () => {
    for (const f of ["README", "INSTALLATION", "DEPLOYMENT", "CONFIGURATION", "ADMIN_GUIDE", "API_DOCUMENTATION", "SECURITY", "TEST_REPORT", "ARCHITECTURE", "TROUBLESHOOTING"]) {
      const file = f === "README" ? "README.md" : `docs/${f}.md`;
      expect(exists(file), f).toBe(true);
      expect(read(file).length, `${f} too short`).toBeGreaterThan(800);
    }
  });
  it("no hard-coded bot tokens or private keys in the source tree", () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (["node_modules", ".next", "storage", ".git", "drizzle"].includes(e.name)) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(ts|tsx|json|md|yml|sh|mjs|example)$/.test(e.name) && !p.includes("tests")) {
          const t = fs.readFileSync(p, "utf8");
          if (/\b\d{8,10}:[A-Za-z0-9_-]{35}\b/.test(t) || /-----BEGIN (RSA |EC )?PRIVATE KEY-----/.test(t)) hits.push(p);
        }
      }
    };
    walk(root);
    expect(hits).toEqual([]);
  });
});
