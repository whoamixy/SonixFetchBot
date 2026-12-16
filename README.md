# Melodia — SonixFetchBot

A complete, self-hosted platform for **legal** music delivery on Telegram: a bot, a Mini App, a web dashboard, an admin panel, a provider system and an audio pipeline — all in one deployable Next.js app with PostgreSQL.

| Surface | Path | What it does |
|---|---|---|
| **Telegram bot** | webhook `/api/telegram/webhook` | Search, quality selection, live-progress downloads, favorites, Premium & donations (Telegram Stars), admin commands |
| **Mini App** | `/miniapp` | Search, player, download center, library, favorites, settings, Premium, profile, support — inside Telegram |
| **Admin panel** | `/admin` | Overview & control room, users & free limits, Premium plans, payments & refunds, broadcasts, bot texts/buttons/emoji/quality, system config, workers, logs, admins & roles, bot settings |
| **REST API** | `/api/miniapp/*`, `/api/admin/*`, `/api/health` | Validated, rate-limited, role-protected |
| **Worker** | in-process (`src/worker/`) | Postgres-backed queue (`FOR UPDATE SKIP LOCKED`), retries with backoff, cancellation, stale-job recovery, broadcasts, cleanup |

Only **public-domain, openly licensed (Creative Commons) or explicitly download-permitted** audio is ever offered. Every track carries a `downloadable` flag and a license; authorisation is re-checked at download time, so a forged button press cannot bypass it. There is no DRM/paywall circumvention anywhere.

## Quick start (local)

```bash
cp .env.example .env          # set DATABASE_URL (+ optional bot vars)
npm install
npx drizzle-kit push          # or: node scripts/migrate.mjs
npm run dev                   # http://localhost:3000  (/  /miniapp  /admin)
```

Quality control (tests use an isolated in-process PGlite database):

```bash
npm run typecheck             # 0 errors
npm test                      # 82 unit tests
npm run test:integration      # 149 integration tests (3 live tests skipped without credentials)
npm run build                 # production build, exit 0
```

## Project structure

```
src/
  app/            Next.js routes: landing, /admin, /miniapp, /api/*
  app/admin/      Admin SPA (views/*.tsx + lib/) — all actions route through /api/admin/*
  bot/            Telegram client, update router, keyboards, screens, emoji registry
  db/             Drizzle schema (no FK constraints — code-orchestrated integrity)
  lib/            Config, logging, HTTP retry, settings, quality, relevance, YouTube signals, link-bypass engine
  providers/      Licensing-aware source adapters (Jamendo, Internet Archive, Audius)
  server/         Admin/miniapp route handlers (auth, quotas, ownership, rate limits)
  services/       Users, search, tracks, downloads, payments, stats, cleanup, seed
  worker/         Postgres-backed queue processor (download → validate → archive → convert → deliver)
scripts/          start.sh (prod entrypoint), migrate.mjs (idempotent migrations)
drizzle/          SQL migrations
tests/            Unit + integration suites (vitest)
docs/             INSTALLATION, DEPLOYMENT, CONFIGURATION, ADMIN_GUIDE, API_DOCUMENTATION,
                  SECURITY, TEST_REPORT, ARCHITECTURE, TROUBLESHOOTING
```

## Environment variables

See [.env.example](.env.example) for the full, commented list. The essentials:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string (required) |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_WEBHOOK_SECRET` / `APP_URL` | Telegram webhook — bot is inert without them |
| `SESSION_SECRET` | 32+ char signing secret for admin sessions (required in prod) |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | Optional first-run seed admin |
| `ADMIN_TELEGRAM_IDS` | Comma-separated Telegram IDs promoted to admin |
| `JAMENDO_CLIENT_ID` | Jamendo provider credential (optional) |
| `STORAGE_DIR` / `TMP_DIR` | Archive + temp directories (default `./storage`) |
| `WORKER_ENABLED` / `WORKER_CONCURRENCY` | In-process worker toggle and concurrency |

Nothing is claimed operational when credentials are missing: admin Health & Search tabs show exactly what is configured.

## Deployment (Railway)

`Dockerfile` (multi-stage, non-root `node` user, ffmpeg included) + `railway.json` (Dockerfile builder, `/api/health` healthcheck, `ON_FAILURE` restart). `scripts/start.sh` migrates then starts `next start`.

1. Push the repo to the connected GitHub remote.
2. In Railway: New Service → Deploy from GitHub repo → `Dockerfile` builder.
3. Add a PostgreSQL service and set `DATABASE_URL` to its public/internal URL.
4. Set `SESSION_SECRET`, `APP_URL` (your Railway domain), `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `ADMIN_TELEGRAM_IDS`.
5. Deploy — the healthcheck at `/api/health` gates the rollout. After the first boot, register the webhook from the admin Health tab (or with `setWebhook`).

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the full checklist, and [docs/ADMIN_GUIDE.md](docs/ADMIN_GUIDE.md) for the panel.

## Architecture decision

This project is **TypeScript-only and single-deployable** by design. Equivalents of the classic Python stack: Drizzle migrations ↔ Alembic, Next.js route handlers ↔ FastAPI, a Postgres `SKIP LOCKED` queue ↔ Redis, an in-process LRU/TTL cache ↔ Redis. Redis is not required — see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Honest limitations

* Telegram bots can upload ≤ 50 MB; larger files are refused with a pointer to the Mini App download.
* Quality conversion needs `ffmpeg` (included in the Docker image; absent locally → originals are delivered and the UI says so).
* Local-disk archive cannot be shared between several Railway services; run API + worker in one service (the default) and scale vertically, or implement the `StorageBackend` interface for S3-style storage.
* Audius exposes few download-enabled tracks; most are stream-only (playable in the Mini App, not downloadable).
* The bot runs in **webhook** mode only (no long-polling).
