#!/bin/sh
# Production entrypoint: migrate, then start Next.js (API + Mini App + Admin + in-process worker).
set -e
node scripts/migrate.mjs
exec node_modules/.bin/next start -p "${PORT:-3000}" -H 0.0.0.0
