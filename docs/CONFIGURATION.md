# Configuration

Two layers: **environment variables** (secrets & infrastructure, set on the host) and **dashboard settings** (texts, plans, providers – stored in the database, editable live in `/admin`).

## Environment variables
| Variable | Required | Default | Purpose |
|---|---|---|---|
| `DATABASE_URL` | yes | – | PostgreSQL connection string |
| `TELEGRAM_BOT_TOKEN` | for bot | – | From @BotFather. Never shown in the dashboard/logs |
| `TELEGRAM_BOT_USERNAME` | no | – | Used for deep links |
| `TELEGRAM_WEBHOOK_SECRET` | for bot | – | Verified on every webhook call (`X-Telegram-Bot-Api-Secret-Token`). The webhook refuses all traffic (HTTP 503) if unset |
| `APP_URL` | for bot | `https://$RAILWAY_PUBLIC_DOMAIN` | Public https base URL |
| `SESSION_SECRET` | recommended | derived fallback | HMAC key for admin & Mini App sessions. Set it explicitly in production |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | no | – | Seeds the first superadmin if none exists |
| `ADMIN_TELEGRAM_IDS` | recommended | – | Comma-separated Telegram IDs promoted to bot admins; also receive Mini App support messages |
| `JAMENDO_CLIENT_ID` | for Jamendo | – | Jamendo API key |
| `AUDIUS_APP_NAME` | no | `TelegramMusicPlatform` | Identifies your app to Audius |
| `STORAGE_DIR` | no | `./storage/archive` | Archive location (mount a volume here) |
| `TMP_DIR` | no | `./storage/tmp` | Temporary download area (auto-cleaned) |
| `WORKER_ENABLED` | no | `true` | `false` = this process only serves HTTP |
| `WORKER_CONCURRENCY` | no | `2` | Parallel jobs per process (1–16) |
| `TELEGRAM_UPLOAD_LIMIT_MB` | no | `50` | Bot upload ceiling |
| `DOWNLOAD_TIMEOUT_SEC` / `DOWNLOAD_STALL_TIMEOUT_SEC` | no | `180` / `30` | Whole-transfer and no-data timeouts |
| `FFMPEG_PATH` | no | `ffmpeg` | Binary for conversion |
| `ARCHIVE_RETENTION_DAYS` / `ARCHIVE_MAX_GB` | no | `0` / `0` | Cleanup policies (0 = off) |
| `TMP_MAX_AGE_MIN` | no | `60` | Age after which temp files are removed |

## Dashboard settings
| Tab | Controls |
|---|---|
| **Bot & Branding** | Brand name, tagline, support contact, accent color; welcome/help/about/privacy/terms texts (Telegram HTML + `{brand}` `{name}` `{tagline}`); every button label; which menu entries show and in what order; announcement banner; notification flags; donation on/off & amounts; maintenance mode; web-guest mode; search result count |
| **Plans & Payments** | Per plan: daily downloads, max file MB, max conversion bitrate (0 = original), concurrent jobs, queue priority, price in Stars, duration, bullet points, active flag |
| **Providers** | Enable/disable, priority (lower = first), result limit, timeout; "Test connection" |
| **Users** | Per-user custom daily limit, Premium grant/revoke, restrict/unblock, bot-admin role (superadmin) |

## Payments (Telegram Stars)
No payment-provider token is needed: invoices use currency `XTR` with an empty provider token. Flow: invoice → `pre_checkout_query` (validated against a pending DB row: owner, amount, currency, single use) → `successful_payment` (re-validated, charge-id unique constraint) → Premium activated by the server only. Refunds: Dashboard → Plans & Payments → *Refund* (calls `refundStarPayment`, rolls back premium time).
Set price/duration in the Plans tab; donation amounts in Bot & Branding → Donations.

## Providers
| Provider | Search | Full audio | Download | Notes |
|---|---|---|---|---|
| Central Archive | yes | yes | yes | Files previously downloaded under an open license |
| Jamendo | yes | yes | only if the artist allows (`audiodownload_allowed`) and a CC license is present | needs `JAMENDO_CLIENT_ID` |
| Internet Archive | yes | yes | only items with a CC/public-domain `licenseurl` | first best audio file of the item |
| Audius | yes | stream only | only for tracks whose artist enabled downloads | preview/stream in the Mini App |

To add a provider implement `MusicProvider` (`src/providers/types.ts`), register it in `src/providers/registry.ts`, and add a row in `ensureProviderRows()`.
