# Admin guide

Open `https://<your-domain>/admin` (works well on phones – use the menu).

## First login
* If `ADMIN_USERNAME` / `ADMIN_PASSWORD` were set, sign in with them.
* Otherwise the page offers **first-run setup** – create the superadmin right after deploying (it locks as soon as one admin exists).
* Wrong passwords: 5 failures lock the account for 15 minutes; logins are rate-limited per IP.

## Roles
| Role | Can do |
|---|---|
| `support` | Read everything, restrict/unblock users |
| `admin` | + edit settings, plans, providers, archive, grant Premium, broadcasts, refunds |
| `superadmin` | + change user roles, manage admin accounts, set/remove the Telegram webhook |

## Tabs
1. **Overview** – control room: users (total/active 24 h / new), downloads (done/failed/queued), queue depth, revenue in Stars, workers alive/dead, storage & donation/refund totals, 14-day download/failed charts. Auto-refreshes every 5 s.
2. **Users** – search by name/@username/Telegram ID; filters (All/Premium/Free/Restricted) + sort (Recent/Name/Premium); open a profile for details, history, payments, favorites; restrict/unblock (reason), grant/revoke Premium, set custom daily limit, change role (bot admin), message a user. Free-tier daily limit is editable at the bottom of the page.
3. **Content** – the bot's live copy: **Texts** (welcome/help/about/privacy/terms/premium intro/donate intro/support info — HTML editor with live preview and validation), **Buttons and menus** (label per button + menu order), **Emoji pack** (live registry from `src/bot/emoji-registry.json` — IDs never shown as editable, since they are code), **Quality** (the four live choices: original/320/192/128 kbps + ffmpeg availability).
4. **Updates** – recent downloads (filter by status), cancel active jobs, and duplicate archived files (shared by file hash).
5. **Broadcast** – write a (Telegram-HTML) message, choose the audience (all / premium / free / active 30 d), optionally schedule a date/time (up to 7 days ahead; the worker auto-starts it, so `WORKER_ENABLED` must be on), send a preview, save as draft, start now, cancel. Delivery runs in the background at ~25 msg/s, honours Telegram 429 `retry_after`, skips users who blocked the bot, and shows sent/failed/blocked counters plus per-broadcast progress.
6. **Plans** – edit Free/Premium parameters (limit, file size, bitrate, concurrent jobs, priority, price, duration, features), enable/disable a plan.
7. **Payments** – transaction list (filter by status: paid/pending/refunded/failed); **Refund** (Telegram refunds the Stars and Premium time is rolled back).
8. **Workers** – per-instance heartbeats and counters (alive < 45 s), ffmpeg availability, worker runtime config, webhook status/errors, failed/stuck job controls (retry a failed job — routed through the same gates as user downloads; clear stuck jobs whose heartbeat is 15+ min stale, requires typing CLEAR), manual cleanup.
9. **Remote config** – providers: enable/disable, priority, request limits/timeouts, **Test connection** (records the result in the live row); plus the full server configuration (values only, never secrets).
10. **Logs** – filter by category (app, error, admin, download, provider, security, worker, payment, bot), level (info/warn/error) and full-text search. Secrets are redacted in stored meta.
11. **Admins** – management of accounts (superadmin only): create (username + password + role), enable/disable, change role, reset password.
12. **Settings** – global bot configuration: branding (name/tagline/support/accent colour), bot texts (summary + link to the editor), privacy "last updated" date, announcement (enabled + message), app features (web guest, maintenance, result limit, downloads/fallback switches).

## Typical tasks
* **Turn on the bot:** set env vars → Workers → *Configure webhook*.
* **Stop a provider that is failing:** Remote config → Providers → untick *Enable*.
* **Give a user Premium as a gift:** Users → open the profile → *Grant premium*.
* **Maintenance:** Settings → Features → *Maintenance mode* = true (admins unaffected).
* **Free disk space:** Workers → *Run cleanup* (tmp + archive retention) or set `ARCHIVE_MAX_GB` / `ARCHIVE_RETENTION_DAYS` and press *Run cleanup*.
* **Refund a wrong payment:** Payments → *Refund* on a paid row (requires the refund permission).

## In Telegram
Admins (IDs in `ADMIN_TELEGRAM_IDS` or role `admin`) can use `/admin` for a quick status + dashboard link. For everyone else the command is indistinguishable from an unknown command.
