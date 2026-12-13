# Deploying on Railway (phone-friendly)

You only need a phone browser, a GitHub account and the Telegram app.

## A. Put the code on GitHub (from your phone)
1. Unzip `Music-Downloader.zip` with any file manager app.
2. In the GitHub mobile app/website create a **private** repository and upload the unzipped files (GitHub web → *Add file → Upload files*). **Do not upload a `.env` file.**

## B. Create the Railway project
1. railway.com → **New Project → Deploy from GitHub repo** → pick the repo. Railway reads `railway.json` and builds the `Dockerfile` (ffmpeg included).
2. In the project press **+ New → Database → Add PostgreSQL**.
3. Open your app service → **Variables** and add:

| Variable | Value |
|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (reference variable) |
| `TELEGRAM_BOT_TOKEN` | token from @BotFather |
| `TELEGRAM_BOT_USERNAME` | bot username without `@` |
| `TELEGRAM_WEBHOOK_SECRET` | random string (A-Z a-z 0-9 _ -, 16+ chars) |
| `SESSION_SECRET` | random 32+ chars |
| `ADMIN_TELEGRAM_IDS` | your numeric Telegram id (from @userinfobot) |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | first dashboard login (10+ char password) |
| `JAMENDO_CLIENT_ID` | optional, free key from developer.jamendo.com |
| `STORAGE_DIR` | `/data/archive` |
| `TMP_DIR` | `/data/tmp` |

4. **Settings → Networking → Generate Domain**. Copy the https URL and add it as `APP_URL` (Railway also exposes `RAILWAY_PUBLIC_DOMAIN`, which is used if `APP_URL` is empty).
5. **Settings → Volumes → New Volume**, mount path `/data` (keeps the music archive across deploys). Without a volume the archive is wiped on every deploy (downloads still work; they are simply re-fetched).
6. Deploy. The service runs `scripts/start.sh`: migrate DB → start server. Railway's health check calls `/api/health`.

## C. Connect Telegram
1. Open `https://<your-domain>/admin`, sign in.
2. **System → Set webhook** (needs `APP_URL`, bot token and webhook secret). The page shows bot name and any webhook errors.
3. In @BotFather set the bot's Menu Button / Mini App URL to `https://<your-domain>/miniapp`.
4. Send `/start` to your bot. 🎉

## D. Services layout
| Service | Needed? | Notes |
|---|---|---|
| **App (API + bot webhook + Mini App + Admin + worker)** | yes | One service, `WORKER_ENABLED=true` (default). |
| **PostgreSQL** | yes | Also the job queue. |
| **Redis** | **no** | Not used (see ARCHITECTURE). |
| **Separate worker** | optional | Only useful with shared/object storage. A second copy of the app with `WORKER_ENABLED=true` is *safe* (queue uses `SKIP LOCKED`, no job runs twice) but cannot see the first service's volume, so keep one service until you implement an S3 `StorageBackend`. |

## E. Reliability features
* `restartPolicyType: ON_FAILURE` (10 retries) and a Docker `HEALTHCHECK` (see `railway.json`, `Dockerfile`).
* Graceful shutdown on SIGTERM (worker stops claiming jobs; in-flight jobs finish for ~8 s; anything left is recovered by the stale-job sweeper after ≤ 2 min).
* Admin → System shows worker heartbeat; Overview shows queue, failures and provider health.
* We do **not** claim 24/7 uptime: add an external monitor (UptimeRobot, Better Stack) on `/api/health`.

## F. Updating
Push to GitHub → Railway redeploys; migrations run automatically at start.

## G. Persistent storage guidance
* Volume size: ~5–10 MB per archived track. Set `ARCHIVE_MAX_GB` (LRU eviction) and/or `ARCHIVE_RETENTION_DAYS` to bound disk usage.
* Metadata is kept when files are evicted; the next authorised download re-fetches the file.
