# Security

## Threat model summary
Public internet app handling Telegram identities, small payments (Stars), admin tools and remote file downloads.

## Controls implemented (and where tested)
| Area | Control | Code | Tests |
|---|---|---|---|
| Secrets | Only from env; `.env.example` has placeholders; `configStatus()` returns booleans; logger redacts keys matching token/secret/password/authorization/hash/cookie | `lib/config.ts`, `lib/log.ts` | `api.test` (system leaks nothing), `deploy.test` (no token patterns in tree) |
| Telegram webhook | Mandatory secret header, constant-time compare, 1 MB cap, update-id de-dup, refuses to run unconfigured | `api/telegram/webhook` | `api.test` webhook suite |
| Mini App auth | `initData` HMAC-SHA256 per Telegram spec, 24 h freshness, signed bearer token bound to user id; token kinds are separated from admin cookies | `lib/security.ts`, `server/miniapp-routes.ts` | `security.test`, `api.test` |
| Admin auth | scrypt password hashes, HMAC-signed HttpOnly+SameSite=Strict(+Secure on https) cookie, DB re-check on each request, lockout after 5 failures, IP+user rate limits, uniform error messages | `server/admin-routes.ts` | `api.test` |
| RBAC | `support` / `admin` / `superadmin` permission map enforced per route; sensitive actions need higher roles | `admin-routes.ts` | `api.test` RBAC |
| CSRF | Cookie is SameSite=Strict **and** mutating requests with a foreign `Origin` are rejected | `originAllowed()` | `security.test`, `api.test` |
| XSS | React escaping; no `dangerouslySetInnerHTML`; admin-authored Telegram-HTML is shown as plain text in the Mini App; Telegram messages escape all dynamic values; only http(s) URLs rendered | `escHtml`, `safeUrl`, `stripHtml` | `security.test` |
| SQL injection | Drizzle parameterised queries only; `LIKE` wildcards escaped; Lucene operators stripped for Internet Archive | `services/tracks.ts`, `providers/internetarchive.ts` | `api.test` (`%` search), `providers.test` |
| Payments | Pending row per invoice (nonce), pre-checkout + success both validate owner/amount/currency/single-use, unique `charge_id`, atomic transaction; client "paid" callback never activates anything | `services/payments.ts` | `bot.test` payment suite incl. concurrency |
| Downloads | Provider re-authorises at download time; scheme allow-list; size cap by plan; content-type + magic-byte + metadata validation; stall/total timeouts; cancellation; temp files cleaned in `finally` | `worker/processor.ts`, `services/audio.ts` | `audio.test`, `pipeline.test` |
| Files | Content-addressed keys (`hash.ext` validated by regex), `safeJoin` blocks traversal, user-supplied names are never used as paths, `nosniff` on file responses | `services/storage.ts`, `lib/security.ts` | `audio.test`, `security.test` |
| Abuse | Sliding-window limits: bot (20 msgs/10 s), Mini App (120/min, search 20/min), guest creation (5/h/IP), admin login, invoices, support | `lib/security.ts` | `security.test` |
| Headers | `nosniff`, `Referrer-Policy`, `Permissions-Policy`; admin: `X-Frame-Options: DENY` + CSP `frame-ancestors 'none'`, no-store; Mini App framable only by Telegram | `next.config.ts` | – |
| CORS | No CORS headers are emitted: APIs are same-origin only | – | – |
| Audit | Admin actions + security events (failed logins, denied permissions, rejected payments, bad webhook secret) are stored in `logs` | `lib/log.ts` | `api.test` |
| Container | Multi-stage image, non-root user, health check | `Dockerfile` | `deploy.test` |

## Known gaps / operator responsibilities
* **Rate limits are per-process memory.** Behind several app replicas the effective limit multiplies; add Redis or an edge limiter if you scale horizontally.
* **First-run setup page** is open until the first admin exists – set `ADMIN_USERNAME`/`ADMIN_PASSWORD` to avoid the race window on public deploys.
* **No CSP for the Mini App/admin scripts** (Telegram's SDK is loaded from telegram.org and Next injects inline scripts). Add a nonce-based CSP if your threat model requires it.
* **No 2FA** for admin accounts. Use long unique passwords.
* **Legal compliance is the operator's duty:** verify the licenses you serve, honour takedown requests (Archive → Remove) and publish accurate privacy/terms texts (editable in the dashboard).
* Dependency audit: run `npm audit` regularly (`npm audit --omit=dev`); see TEST_REPORT for the status at delivery.

## Reporting
Open a private security advisory on your repository or email the operator contact configured in *Bot & Branding*.
