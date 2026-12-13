# 🎵 Melodia — Telegram Music Platform

A complete, deployable platform for **legal** music delivery on Telegram:

| Component | Where | What it does |
|---|---|---|
| **Telegram bot** | `src/bot/` → webhook `/api/telegram/webhook` | Commands, inline menus, search, quality choice, live-progress downloads, Premium & donations (Telegram Stars) |
| **Mini App** | `/miniapp` (`src/app/miniapp/`) | Home, search, player, download center, library, favorites, settings, Premium, profile, support |
| **Admin dashboard** | `/admin` (`src/app/admin/`) | Analytics, users, archive, providers, bot texts/buttons, plans, payments/refunds, broadcasts, logs, system |
| **REST API** | `/api/miniapp/*`, `/api/admin/*`, `/api/health` | Validated, rate-limited, role-protected |
| **Providers** | `src/providers/` | Jamendo, Internet Archive, Audius + local archive; per-provider enable/disable/health |
| **Audio engine** | `src/services/audio.ts`, `src/worker/processor.ts` | Magic-byte detection, metadata/duration validation, ID3 tagging + cover, optional ffmpeg conversion, SHA-256 dedupe |
| **Worker** | `src/worker/` | Postgres-backed queue (`FOR UPDATE SKIP LOCKED`), retries with backoff, cancellation, stale-job recovery, broadcasts, cleanup |

> ### Architecture decision (please read)
> The brief suggested Python (aiogram/FastAPI/SQLAlchemy/Alembic/Redis). This project was built inside a
> **Next.js + PostgreSQL (Drizzle ORM) runtime**, so the *entire* platform is **TypeScript** in one deployable app.
> Equivalents: Drizzle migrations ↔ Alembic, route handlers ↔ FastAPI, a Postgres `SKIP LOCKED` queue ↔ Redis queue,
> an in-process LRU/TTL cache ↔ Redis cache. **Redis is not required**; see [ARCHITECTURE](docs/ARCHITECTURE.md#why-no-redis) for the trade-offs.

## Legal model
Only audio that is **public-domain, openly licensed (Creative Commons), or explicitly download-enabled by the rights holder** is ever offered for download. Each track carries `downloadable`, `license` and `licenseUrl`; the bot caption and ID3 comment include the license. The server re-checks authorisation with the provider at download time (a forged button press cannot bypass it). Spotify/Apple-style catalogues are **not** download providers and there is no DRM/paywall circumvention anywhere.

## Quick start (local)
```bash
cp .env.example .env            # fill DATABASE_URL (+ optional bot vars)
npm install
npx drizzle-kit push            # or: node scripts/migrate.mjs
npm run dev                     # http://localhost:3000   (/admin, /miniapp)
npx vitest run                  # full test-suite (uses an isolated app_test database)
```
Phone-friendly Railway deployment: **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**.

## Documentation
[Installation](docs/INSTALLATION.md) · [Deployment (Railway)](docs/DEPLOYMENT.md) · [Configuration](docs/CONFIGURATION.md) · [Admin guide](docs/ADMIN_GUIDE.md) · [API](docs/API_DOCUMENTATION.md) · [Security](docs/SECURITY.md) · [Test report](docs/TEST_REPORT.md) · [Architecture](docs/ARCHITECTURE.md) · [Troubleshooting](docs/TROUBLESHOOTING.md)

## Integrations needing external credentials
| Integration | Variable | Without it |
|---|---|---|
| Telegram bot | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `APP_URL` | Dashboard + Mini App (guest mode) work; bot is inactive |
| Telegram Stars payments | same bot token (no provider token needed) | Premium/donations unavailable |
| Jamendo | `JAMENDO_CLIENT_ID` | Provider shows "not configured" and is skipped |
| Internet Archive, Audius | none | – |

Nothing is claimed operational when its credentials are missing: the System tab shows exactly what is configured.

## Known limitations (honest list)
* Telegram bots can upload ≤ 50 MB; larger files are refused with a pointer to the Mini App download.
* Quality conversion needs `ffmpeg` (included in the Docker image; absent in some dev machines → originals are delivered and the UI says so).
* Local-disk archive can't be shared between several Railway services; run API+worker in one service (default) and scale vertically, or implement the `StorageBackend` interface for S3-style storage.
* Audius currently exposes few download-enabled tracks; most are stream-only (playable in the Mini App, not downloadable).
* An Internet Archive "item" can contain many files; the first best-quality audio file is delivered.
* Bot runs in **webhook** mode only (no long-polling).
