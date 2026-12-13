# Troubleshooting

First stop: **Admin → System** (what is configured, webhook errors, worker heartbeat) and **Admin → Logs** (filter `error`, `security`, `download`).

| Symptom | Likely cause | Fix |
|---|---|---|
| Bot never answers | Webhook not set / wrong secret / `APP_URL` not https | System → *Set webhook*; check "last error" shown there. Ensure `TELEGRAM_WEBHOOK_SECRET` matches and uses only `A-Z a-z 0-9 _ -` |
| Webhook returns 503 | `TELEGRAM_WEBHOOK_SECRET` or token missing in the running service | Add the variables and redeploy |
| Webhook returns 403 in logs ("invalid secret") | Secret changed after setting webhook, or someone is probing | Press *Set webhook* again |
| Downloads stay "queued" | No worker heartbeat (`WORKER_ENABLED=false`, crashed process) | System → Workers; set `WORKER_ENABLED=true`; check deploy logs |
| "Source refused the download (HTTP 4xx)" | Provider no longer allows/hosts the file | Expected for removed tracks; retry another result |
| "File exceeds your plan limit" | File bigger than the plan's `maxFileMb` | Raise it in Plans, or upgrade the user |
| "Telegram bots can upload at most 50 MB" | Telegram bot API limit | Download through the Mini App instead |
| Quality options show only "Original" | `ffmpeg` missing, or source bitrate ≤ option, or plan cap | Use the Docker image (has ffmpeg); this is by design (no upscaling) |
| Jamendo "not configured" | `JAMENDO_CLIENT_ID` missing | Add it (free key) |
| Provider shows `error` | API outage / rate limiting | Providers → *Test connection* → read last error; disable temporarily. The app degrades gracefully (other providers still answer) |
| Mini App says "Please open this app from the Telegram bot" | Web guest mode disabled and no Telegram `initData` | Open via the bot button, or enable *allowWebGuest* in Bot & Branding → Features |
| Mini App "Telegram signature check failed" | Bot token in env differs from the bot that opened the app | Use the token of the same bot |
| Payments button disabled | Opened outside Telegram or as guest | Open from the bot |
| Paid but not premium | `successful_payment` not received (webhook down) | Check webhook; the payment stays `pending` – nothing is lost. After fixing the webhook ask the user to contact support; verify the charge in Payments |
| `relation "users" does not exist` | Migrations not applied | `node scripts/migrate.mjs` (automatic in `scripts/start.sh`) |
| Migration prints "tables already exist" | DB created via `drizzle-kit push` | Harmless; migration is skipped |
| Archive empty after redeploy | No volume mounted on `/data` | Add a Railway volume at `/data` |
| Disk full | Archive growth | Set `ARCHIVE_MAX_GB`, press *Run cleanup now* |
| Dashboard login locked | 5 wrong attempts | Wait 15 min, or a superadmin edits the account (`PATCH /admins/:id` resets the lock) |
| Forgot every admin password | – | In the DB: `delete from admin_users;` then set `ADMIN_USERNAME`/`ADMIN_PASSWORD` and restart (or use first-run setup) |
| `npm run build` fails on `DATABASE_URL is required` | Variable missing at build time | Dockerfile sets a placeholder; for custom builds export any URL during build |

## Useful commands
```bash
curl https://<app>/api/health
node scripts/migrate.mjs
psql "$DATABASE_URL" -c "select status, count(*) from downloads group by 1"
psql "$DATABASE_URL" -c "select * from logs where level='error' order by id desc limit 20"
```
