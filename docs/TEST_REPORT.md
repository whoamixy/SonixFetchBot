# Test report

Commands: `npm test` (Vitest 5 unit suite) and `npm run test:integration` (integration suite, in-process PGlite aliased over `@/db`). Unit tests are pure and need no database; the integration config runs the same DB-backed suites against an in-process WASM Postgres; files run sequentially (`fileParallelism:false`), every DB-backed file starts with `freshDb()` (truncate + re-seed + cache reset). Telegram is replaced with an injectable fake transport; storage/temp directories are per-run temp dirs; audio fixtures are generated in-process (valid PCM WAV) and served from local HTTP servers. No test touches the network except the opt-in live file.

## Result
```
npm test (unit)              Test Files  7 passed (7)   ·  Tests  82 passed (82)
npm run test:integration     Test Files  9 passed | 1 skipped (10)
                            Tests  149 passed | 3 skipped (152)   (skipped = opt-in live checks needing credentials)
npm run typecheck           0 errors
npm run build               exit 0
```
Also green at delivery: `next build`, and the live `/admin` → HTTP 200 smoke check against the production build.

## Coverage by requirement
| Requirement | File | What is verified |
|---|---|---|
| Bot commands | `bot.test.ts` | `/start /help /about /privacy /terms /quality /settings /premium /donate /menu /cancel /admin`, command parsing with `@bot` suffix, user creation, restricted users, non-private chats, duplicate update ids, admin-only command hiding |
| Callback handlers | `bot.test.ts` | menu, track view, download, cancel, pagination state, quality selection (+ invalid values), favorites toggle, donor opt-in |
| Search | `bot.test.ts`, `api.test.ts` | metadata rendering (title, artist, album, duration, source quality, provider), locked tracks, no-results, Mini App validation/rate limit, no file paths leaked |
| Provider adapters (mocked) | `providers.test.ts` | Jamendo/Audius/Internet Archive mapping, license parsing, **download refusal** when not permitted, URL building, query sanitising |
| Provider adapters (live) | `live.test.ts` (opt-in) | Real Internet Archive search + HEAD on resolved downloads, real Audius search. Result when run on the build machine: IA 5 results, 3/3 download URLs HTTP 200 `audio/mpeg`; Audius 10 results, 10 streamable, **0 download-enabled** (reported honestly) |
| Download pipeline | `pipeline.test.ts` | End-to-end fetch→validate→tag→archive→deliver, archive cache hit (no provider call), SHA-256 dedupe across records, plan size limit (permanent failure), transient retry with backoff, max attempts, **mid-download cancellation**, Telegram upload then cached `file_id`, temp cleanup |
| Audio validation | `audio.test.ts` | Magic-byte detection, real parse of WAV (duration/bitrate), fake/tiny/short/oversize rejection, storage key validation, traversal blocked |
| Network handling | `audio.test.ts` | Progress, Content-Length cap, HTML/4xx rejected, 5xx transient, **stall timeout**, abort signal, scheme allow-list |
| Queue processing | `pipeline.test.ts` | `SKIP LOCKED` exactly-once under 8 concurrent claimers, priority ordering, stale-job recovery |
| Database operations | all DB suites | Upserts, transactions, unique-violation handling, truncation isolation |
| API endpoints | `api.test.ts` | Admin (users, tracks, providers, settings, plans, payments, broadcasts, logs, system, admins), Mini App (auth, config, me, search, downloads, favorites, invoice, support), health, webhook |
| Admin authentication | `api.test.ts` | Setup-once, cookie flags, uniform errors, lockout, session forgery, disabled accounts, logout |
| User permissions / RBAC | `api.test.ts` | support vs admin vs superadmin matrix; users can't read others' downloads; mini-vs-admin token separation |
| Subscription logic | `quality.test.ts`, `bot.test.ts`, `api.test.ts` | Effective plan/expiry, stacking days, limits, grant/revoke, custom limits |
| Payment verification | `bot.test.ts`, `api.test.ts` | Invoice shape (XTR), pre-checkout validation, wrong amount/user/forged payload rejected, **no activation before verified payment**, duplicate & concurrent delivery → single activation, donations, refunds roll back Premium |
| Mini App API integration | `api.test.ts` | initData HMAC valid/invalid/expired, guest mode on/off, ownership checks, quality vs plan |
| Security-sensitive workflows | `security.test.ts`, `api.test.ts` | scrypt, token tamper/expiry, rate limiter, CSRF origin, path traversal, XSS escaping, secret redaction, webhook secret |
| Broadcast | `api.test.ts` | Batch delivery, audience targeting, blocked-user flagging, preview, validation |
| Deployment configuration | `deploy.test.ts` | Dockerfile (ffmpeg, non-root, healthcheck), railway.json (health check, restart policy), `.env.example` completeness and placeholder-only, `.gitignore`, migrations cover all tables, docs present, **no token/private-key patterns in source** |

## Not covered / caveats
* **Browser UI** (Mini App & Admin React components) has no automated component/E2E tests. They are type-checked, built, and exercised through the same API calls the tests make; a manual smoke test on a phone is recommended after deployment.
* **Real Telegram** (webhook delivery, Stars invoices, `openInvoice`, refunds) cannot be exercised without a real bot token; those paths are tested against a faithful fake transport and the documented Bot API shapes. Please run one real purchase + refund with a small Stars amount after deploying.
* **Jamendo** live calls need a client id; only mocked tests run by default.
* **ffmpeg conversion** is covered by unit tests of the quality rules, but the ffmpeg process itself is not run in CI (not installed in the build sandbox). The Docker image installs it.
* Load/performance testing has not been performed.

## Dependency audit
`npm audit --omit=dev` at delivery: 1 *low* advisory (esbuild dev-server file read on Windows, pulled in by drizzle-kit tooling; not part of the runtime server). Run `npm audit` periodically.
