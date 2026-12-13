# API documentation

All responses are JSON (`content-type: application/json`, `cache-control: no-store`) except file streaming. Errors: `{ "error": "message", "code": "machine_code" }` with the proper HTTP status. Request bodies are capped (100 KB) → `413`.

## Telegram webhook
`POST /api/telegram/webhook` — header `X-Telegram-Bot-Api-Secret-Token` **must** equal `TELEGRAM_WEBHOOK_SECRET` (403 otherwise, 503 if unconfigured). Always answers `200` for valid updates to prevent Telegram retry storms; handler errors are logged.

## Health
`GET /api/health` → `{ ok, db:{ok,latencyMs}, bot:{configured}, worker, time }` — 500 when the DB is unreachable. No secrets.

## Mini App API — base `/api/miniapp`
Auth: `Authorization: Bearer <token>` (or `?token=` for `<audio>`/download links). Rate limit: 120 req/min per user.

| Method & path | Body / query | Description |
|---|---|---|
| `POST /auth` *(public)* | `{ initData }` **or** `{ guestToken? }` | Verifies Telegram `initData` HMAC (max age 24 h) → `{ token, user, mode: "telegram"\|"guest" }`. Guest mode can be disabled by admins (403 `telegram_required`) |
| `GET /config` *(public)* | – | Branding, plans, donation amounts, texts |
| `GET /me` · `PATCH /me` | `{ quality?, showDonor? }` | Profile & usage; quality validated against plan (403 `premium_required`) |
| `GET /home` | – | Popular, instantly-available, my recent |
| `GET /search?q=` | q ≥ 2 chars | Federated search (20/min). Results carry `downloadable`, license, `playUrl` |
| `GET /tracks/:id` | – | Detail + allowed `qualities` + favorite flag |
| `POST /downloads` | `{ trackId, quality? }` | Queue a job (422 with `code`: `not_downloadable`, `daily_limit`, `busy`, `restricted`) |
| `GET /downloads` · `GET /downloads/:id` | – | History / live status (`stage`, `progress`, `position`, `fileUrl` when done). Owner only |
| `POST /downloads/:id/cancel` | – | Cancel queued/running job |
| `POST /downloads/:id/send` | – | Deliver the finished file to the user's Telegram chat |
| `GET /file/:id` | – | Download finished file (Range supported). Owner only |
| `GET /stream/:trackId` | – | Stream an archived track (Range supported) |
| `GET /library` · `GET /favorites` · `POST /favorites/:trackId` | – | Library; toggle favorite |
| `POST /invoice` | `{ kind:"premium", plan }` or `{ kind:"donation", amount }` | Creates a pending payment + Stars invoice link for `WebApp.openInvoice`. Premium is **only** activated by the verified `successful_payment` webhook |
| `POST /support` | `{ message }` | Forwards to `ADMIN_TELEGRAM_IDS` (3/hour) |

## Admin API — base `/api/admin`
Auth: HttpOnly, `SameSite=Strict` cookie `md_admin` (12 h) set by `POST /auth/login`. Mutations must be same-origin (Origin check). Permission column: `r` read, `w` write, `u` users:write, `b` broadcast, `$` refund, `S` superadmin.

| Endpoint | Perm | Notes |
|---|---|---|
| `GET /auth/me`, `POST /auth/setup`, `POST /auth/login`, `POST /auth/logout` | public | setup only while no admin exists; login rate-limited + lockout |
| `GET /stats` | r | Overview metrics, 14-day series, provider & health data |
| `GET /users?q&filter&page`, `GET /users/:id` | r | |
| `PATCH /users/:id` | u (+w for premium/limits, S for role) | `status`, `reason`, `grantPremiumDays`, `revokePremium`, `customDailyLimit`, `role` |
| `GET /tracks?q&archived&page`, `GET /tracks/duplicates` | r | |
| `PATCH /tracks/:id` · `DELETE /tracks/:id/file` · `DELETE /tracks/:id` | w | hide; delete file only; delete record+file |
| `GET /downloads?status` · `POST /downloads/:id/cancel` | r / w | |
| `GET /providers` · `PATCH /providers/:key` · `POST /providers/:key/test` | r / w / w | `enabled`, `priority`, `config{limit,timeoutMs}` |
| `GET /settings` · `PUT /settings/:group` | r / w | groups: `bot.branding`, `bot.texts`, `bot.buttons`, `bot.menu`, `bot.announcement`, `bot.notifications`, `bot.donation`, `app.features`; unknown fields dropped, types validated |
| `GET /plans` · `PUT /plans/:key` | r / w | |
| `GET /payments?status` · `POST /payments/:id/refund` | r / $ | nonce never returned |
| `GET /broadcasts` · `POST /broadcasts` · `POST /broadcasts/preview` · `POST /broadcasts/:id/start` · `…/cancel` | r / b | |
| `GET /logs?category&level&q` | r | last 150 |
| `GET /system` · `POST /system/webhook` · `POST /system/cleanup` | r / S / w | config *status* only (booleans) |
| `GET /admins` · `POST /admins` · `PATCH /admins/:id` | S | |

### Example
```bash
curl -c jar -X POST https://app/api/admin/auth/login -H 'content-type: application/json' \
  -d '{"username":"boss","password":"…"}'
curl -b jar https://app/api/admin/stats
```
