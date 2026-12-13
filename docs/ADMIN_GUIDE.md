# Admin guide

Open `https://<your-domain>/admin` (works well on phones – use the ☰ menu).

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
1. **Overview** – users (total/active/new), downloads (total/successful/failed/active), premium subscribers, revenue in Stars, 14-day charts, provider status, worker/DB/disk health, top tracks. Auto-refreshes.
2. **Users** – search by name/@username/Telegram ID; open a profile for history, payments, plan; restrict/unblock (reason), grant/revoke Premium, custom daily limit, bot-admin role.
3. **Archive** – every stored track with license, format, size, hash, download count. Hide/unhide, delete file only, remove entry; *Duplicates* shows records sharing one file (storage already dedupes by SHA-256).
4. **Downloads** – live queue/history with stage and progress, errors and retry attempts; cancel jobs.
5. **Providers** – capability badges, request/failure counters, latency, last API error; enable/disable, priority, limits; **Test connection**.
6. **Bot & Branding** – edit every message and button, menu entries/order, announcement, donation amounts, maintenance & guest mode. Changes apply within ~10 s.
7. **Plans & Payments** – edit Free/Premium parameters; transaction list; **Refund** (Telegram refunds the Stars and Premium time is rolled back).
8. **Broadcast** – write (Telegram HTML), choose audience (all / premium / free / active 30 d), **Send preview** to yourself, save draft, **Send**. Delivery runs in the background at ~25 msg/s, honours Telegram 429 `retry_after`, skips and flags users who blocked the bot, and shows sent/failed/blocked counters.
9. **Logs** – filter by category (app, error, admin, download, provider, security, worker, payment, bot) and level. Admin actions are audited with the admin's username. Secrets are redacted.
10. **System** – which env vars are set (never the values), bot identity, webhook status/errors, worker heartbeats, manual cleanup, admin accounts.

## Typical tasks
* **Turn on the bot:** set env vars → System → *Set webhook*.
* **Stop a provider that is failing:** Providers → untick *Enabled*.
* **Give a user Premium as a gift:** Users → open → *Grant (days)*.
* **Maintenance:** Bot & Branding → Features → `maintenance = true` (admins unaffected).
* **Free disk space:** Archive → delete files, or set `ARCHIVE_MAX_GB` and press *Run cleanup now*.
* **Takedown request:** Archive → search → *Remove* (deletes file and record) – the license/source columns help you verify the claim.

## In Telegram
Admins (IDs in `ADMIN_TELEGRAM_IDS` or role `admin`) can use `/admin` for a quick status + dashboard link. For everyone else the command is indistinguishable from an unknown command.
