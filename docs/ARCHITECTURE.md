# Architecture

```
                ┌────────────── Telegram ──────────────┐
                │ updates (webhook)      Mini App (WebView) │
                └───────┬───────────────────────┬──────┘
                        ▼                       ▼
 ┌────────────────────────────── Next.js app (one deployable) ────────────────────────────┐
 │ /api/telegram/webhook ─► bot/handlers.ts ─┐   /api/miniapp/* ─► server/miniapp-routes  │
 │ /api/admin/*  ─► server/admin-routes      │   /miniapp  /admin  (React clients)         │
 │                                           ▼                                              │
 │   services/: users · tracks · search · downloads · payments · broadcast · stats · cleanup│
 │   providers/: jamendo · internetarchive · audius · (archive)  ◄─ registry (DB-driven)    │
 │   worker/:   queue.ts (claim/recover/housekeeping)  processor.ts (download pipeline)     │
 └───────────────┬──────────────────────────────────────────────────────┬─────────────────┘
                 ▼                                                      ▼
        PostgreSQL (Drizzle)                                  StorageBackend (local volume)
  users plans providers tracks downloads                      aa/<sha256>.<ext>  (content-addressed)
  favorites payments settings broadcasts logs admin_users
```

## Module map
* `src/db/schema.ts` – tables; `drizzle/` – generated SQL migrations (`scripts/migrate.mjs` applies them under an advisory lock).
* `src/lib/` – config, security primitives, quality/limit rules (pure, unit-tested), settings with defaults, API router/validators, HTTP retry helper, structured logger.
* `src/providers/` – adapters implementing `MusicProvider` with **separate capabilities** (search, metadata, artwork, preview, fullAudio, download) and `resolveDownload()` that throws `NotAuthorizedError` unless the source+license permit it.
* `src/bot/` – thin Telegram client (injectable transport for tests), update handlers, screens, keyboards.
* `src/worker/` – queue + processor; started from `src/instrumentation.ts` when `WORKER_ENABLED != false`.
* `src/app/` – pages and route handlers. `/miniapp` and `/admin` are client SPAs talking to the REST API.

## Download pipeline
1. **Request** (bot button / Mini App) → `enqueueDownload`: user status, track `downloadable`, daily limit (plan or per-user override), concurrency, idempotency (same track already active → same job).
2. **Queue** row inserted with plan priority. Workers claim with `UPDATE … WHERE id = (SELECT … FOR UPDATE SKIP LOCKED)` → exactly-once pickup across slots/instances.
3. **Authorise** with the provider again (`resolveDownload`).
4. **Fetch** to a temp file: streaming, size cap (plan), content-type check, stall + total timeouts, progress from real bytes/`Content-Length`, DB cancellation polled every 1.5 s → `AbortSignal`.
5. **Validate**: magic bytes → `music-metadata` parse → duration/size bounds.
6. **Archive**: SHA-256 of the source file; if the key exists the file is reused (dedupe), else ID3 tags + cover (MP3) are written and the file is stored content-addressed.
7. **Variant**: `resolveQuality` (never upscale; plan cap; ffmpeg optional) – cached under `tmp/variants`.
8. **Deliver**: bot → `sendAudio` (cached `file_id` when possible, else multipart upload ≤ 50 MB); Mini App → file/stream endpoints or "send to chat".
9. **Record**: job `done`, `download_count`, bytes, bitrate; status message edited. Failures: permanent errors fail immediately with a user-readable reason; transient ones retry with exponential backoff (5 s, 10 s, …) up to `max_attempts`; crashed workers are recovered by a heartbeat sweeper.

Progress messages are driven by real stage transitions and byte counts – there is no simulated progress.

## Subscriptions & payments
`plans` rows drive limits. A user is premium iff `plan != 'free'` **and** `premium_until > now()`; an interval job flips expired users to `free` and notifies them. Payments are described in SECURITY.md.

## Why no Redis
The brief recommends Redis for queues/caches/coordination. Here PostgreSQL already provides a correct, observable, restart-safe queue (`SKIP LOCKED`), the data volumes involved are small, and one fewer service makes phone-based Railway deployment simpler and cheaper. Trade-offs: (1) search cache and rate-limit counters are per-process; (2) very high throughput would want a dedicated broker. Both are isolated behind small modules (`services/search.ts` cache, `lib/security.ts#rateLimit`) so Redis can be introduced without touching business logic.

## Scaling path
* Vertical: raise `WORKER_CONCURRENCY` and the plan's `concurrentJobs`.
* Horizontal: implement `StorageBackend` for S3-compatible storage, run N replicas (queue is already multi-worker safe), move rate limits/search cache to Redis.

## Configuration of behaviour without redeploy
`settings` table (validated groups) + `plans` + `providers` rows are read with a 10 s cache so admin edits take effect quickly.
