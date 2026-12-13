# Installation

## Requirements
* Node.js 22+, npm 10+
* PostgreSQL 14+ (16 recommended)
* *Optional:* `ffmpeg` on PATH (enables 128/192/320 kbps MP3 conversion)

## 1. Get the code
```bash
unzip Music-Downloader.zip -d music-downloader && cd music-downloader
npm install
```

## 2. Configure
```bash
cp .env.example .env
```
Minimum for a working dashboard + Mini App (guest mode):
```
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/music
SESSION_SECRET=<openssl rand -hex 32>
```
Add the Telegram variables when you are ready (see [CONFIGURATION](CONFIGURATION.md)).

## 3. Create the database schema
```bash
createdb music                 # or create it with any Postgres tool
node scripts/migrate.mjs       # applies ./drizzle/*.sql (idempotent)
```
(`npx drizzle-kit push` also works for development.)

## 4. Run
```bash
npm run dev          # development
npm run build && sh scripts/start.sh   # production-like (migrates, then starts)
```
Open `http://localhost:3000/admin`. If you did not set `ADMIN_USERNAME`/`ADMIN_PASSWORD`, the page shows **first-run setup**: create the superadmin immediately.

## 5. Docker (recommended for servers)
```bash
cp .env.example .env     # set POSTGRES_PASSWORD, TELEGRAM_*, APP_URL, SESSION_SECRET …
docker compose up --build
```
The image installs ffmpeg, runs as a non-root user, migrates on start and exposes `/api/health`.

## 6. Connect Telegram
1. In Telegram open **@BotFather → /newbot**, copy the token into `TELEGRAM_BOT_TOKEN`; put the bot's username in `TELEGRAM_BOT_USERNAME`.
2. Choose a random `TELEGRAM_WEBHOOK_SECRET` (16–256 chars of `A-Z a-z 0-9 _ -`).
3. Your app must be reachable over **https** (`APP_URL=https://…`). For local testing use a tunnel (e.g. `cloudflared tunnel --url http://localhost:3000`).
4. Sign in to `/admin → System → Set webhook`. This registers the webhook (with the secret) and the command list.
5. Mini App button: in **@BotFather → /mybots → your bot → Bot Settings → Menu Button** (or *Configure Mini App*) set the URL to `APP_URL/miniapp`. The bot's main menu also shows an "Open Mini App" button automatically.
6. Put your numeric Telegram ID in `ADMIN_TELEGRAM_IDS` to unlock `/admin` inside the bot.

## 7. Run the tests
```bash
npx vitest run                          # offline, isolated `app_test` DB is created automatically
LIVE_TESTS=1 npx vitest run tests/live.test.ts   # optional: real provider APIs
```
