# 05 — Non-functional requirements and security

> Security, performance, exam-peak load, caching, observability, privacy, accessibility, backup and disaster recovery. Numbers marked **(target)** are proposals for the owner to confirm. Numbers marked **(code)** come from the code and are cited.

## 1. Threat model in one table

| Asset | Threat | Today (app) | Web control |
|---|---|---|---|
| Student account | Takeover through add-phone IDOR + offline OTP brute force (S3 + S4) | **Open** | M0 fix (§2) + identity only from the session |
| Student account | Password guessing; account enumeration (S6) | Open: no throttle, 404 vs 401 | BFF limits + one generic error; Odoo throttle in M0 |
| Registration | Phone never verified (S1); session hijack (S2) | Open | M0 fix |
| SMS/WhatsApp budget | SMS pumping through scripted OTP sends | Only a 60 s floor per number | Turnstile + per-phone/IP/day limits in the BFF |
| Moodle token | Theft from the browser (XSS, storage) | App keeps it in secure storage; the browser build in `localStorage` | Never sent to the browser. Encrypted at rest in the BFF DB. Files proxied. |
| Odoo app keypair | Abuse of `/api/call` | Already public in the app bundle | Kept server-side (adds no exposure). Real fixes are server-side in Odoo (M0). |
| Exam integrity | Answers or timing tampered | Moodle authoritative | Same: Moodle authoritative. The web sends only form values. |
| Exam content | Leak via screenshots | FLAG_SECURE etc. (client-only) | Watermark, app-only flag, Moodle shuffle/random (03, D7) |
| Payments | Double charge; spoofed success | Idempotency key; signed webhooks in Odoo | BFF-owned idempotency key; success read only from `poll_cart_payment` |
| Ad-platform data | Personal data of minors sent to Meta/TikTok | No tracking in the app | Consent first; hashed identifiers only with marketing consent (§7) |

## 2. M0: pre-existing issues to fix before the marketing launch

The app must not change, so every fix must keep **the app's current requests working**. Each fix needs a staging regression run of the app's flows.

| # | Fix | Backward-compatibility note |
|---|---|---|
| S1 | Re-saving `account_signup` with a different phone resets `otp_verified`. `registration_complete` requires that the verified phone equals the session phone. | The app already does OTP straight after signup (STEP_SEQUENCE), so normal flows are unaffected. **Test:** going back and changing the phone in the app. |
| S2 | `_check_for_existing_session` must not return another session's `registration_token`. Return a "verify this phone" state; hand over the token only after OTP succeeds for that phone. | **Check first how the app handles that response** (`APP/.../account-signup/account-signup.ts:388-409`). If the app needs the token immediately, issue a *new* session bound to OTP instead. |
| S3 | User-scoped handlers (`account_phones`, `account_add_phone_*`, `change_password`, cart, wallet, coupons) check that the caller is that student. **Recommended:** at every successful credential resolution (login, registration complete, forgot-password reset), record `device_token → account`, and require the caller's `device_token` to map to the account of the `moodle_user_id`. | The app sends `device_token` on every call once its device is registered (`APP/src/core/services/odoo-api.ts:705-710`). Gap: if device registration failed, the app has no token. Start in **log-only mode** for 2 weeks to measure the gap, then enforce. The BFF always sends a token. |
| S4 | The add-phone token is encrypted, not just signed. The OTP hash is salted (HMAC with a server secret). The attempt counter lives server-side, not in the token. | Token format is opaque to the app; no change |
| S5 | HMAC keys come from a random secret in `ir.config_parameter` (created at module upgrade), not from `database.uuid`. | Tokens in flight (5–10 min) become invalid once, at deploy time |
| S6 | Odoo-side throttle on `resolve_moodle_credentials`, `change_password`, `activate_coupon_code` and OTP verify, per identifier and per IP. | The app is unaffected under normal use. Status codes are kept (the app may depend on them); the BFF unifies messages for the web. |
| S7 | App passwords are stored hashed (passlib, as Odoo does for `res.users`). The Moodle password field gets `groups=` restricted to LMS managers. | The app sends plaintext over TLS, as before; the server verifies the hash. A one-time migration hashes existing values. **The Moodle password must stay retrievable,** because it is returned to the app. |
| S8 | Device-token minting stays key-only (it is inherent). With S3 the token alone proves nothing. | — |
| MS1 | Moodle `mod_bubblesheetquiz`: `upload_scan` checks attempt ownership. Start/save/process are removed from the mobile service or refuse paper-only quizzes. | The app never calls them (01 §C.3) |
| MS2 | Moodle `local_odoo`: grant Manager only to an explicit Odoo group; allowlist `sso.php` redirect targets. | Staff SSO only |
| MS3 | Moodle config: confirm guest access is off on paid courses (it gates `mod_video` URLs today). Confirm the hand-made `odoo` service token in production has an expiry and an IP restriction. | Config only |

### 2.1 M0 as built (mediafish_lms branch `m0-security-fixes`, mf_lms_api 19.0.1.17.0)

Where the build differs from the table above:

- **S1**: no extra field. `_save_account_signup_step` is the only writer of `phone_e164`. It clears `otp_verified` and the armed code when the phone changes, so the existing completion check holds.
- **S2**: the app needs the token immediately, so the new session keeps its own token. A successful `registration_verify_otp` adopts the older session for that phone: its saved data continues under the new token, and its old token dies. A code sent on the older session still verifies when the new send hits the 60 s throttle. Attempts count on the session that holds the code.
- **S3**: log-only. Devices learn their accounts when credentials are handed out. Bindings and the deprecated bound partner are backfilled at upgrade. The check sits in `_resolve_account_from_moodle_user`, which every user-scoped handler calls. In `enforce` mode a mismatch answers each handler's existing "account not found".
- **S4**: no hash and no counter in the token. It carries the `mf_lms_messages` row id, as forgot-password already does (`_otp_check_message`). Nothing in the token needs encrypting.
- **S5**: as planned (`mf_lms_api.hmac_secret`, created on install and upgrade).
- **S6**: counts failures in a database table. Limits: 10 wrong passwords per identifier and 10 per account on change-password, per 15 min; 20 wrong codes per phone per hour; 300 failures per public client IP on login and activation codes. Per-IP counting is skipped for non-public addresses. It can be switched off (`mf_lms_api.throttle_ip_limit=0`) or exempted for the BFF (`mf_lms_api.throttle_ip_exempt`).
- **S7**: **not built; needs an owner decision.** Teachers' Moodle passwords are kept equal to their plaintext app passwords (`mf.lms.account.moodle._mf_teacher_app_password`). Hashing would push a hash to Moodle. Support views also show passwords.

## 3. Web application security (OWASP ASVS L2 as the bar)

**Authentication and session**
- Opaque 256-bit session id in `__Host-exam_sid` (HttpOnly, Secure, SameSite=Lax, Path=/). Rotated at login; 30-day sliding lifetime; 12 h idle.
- Logout deletes the server row only. **The Moodle token is never revoked by the web** (it is shared with the app).
- **Admin site (added 2026-12-03, 03 D6):**
  - a separate `__Host-` cookie on admin.exam.tadreb.live only, 8 h idle and 24 h maximum;
  - password (ECMS `password.ts` hashing) **and** an authenticator-app code (TOTP) on every login;
  - the TOTP secret is stored encrypted with the BFF's secret box;
  - admin routes (`/api/admin/*`, `/__preview/*`) are refused on the public host, and student routes are refused on the admin host;
  - every login, publish, course change and account change writes `admin_audit`.

**Rate limits in the BFF** (target; the OTP values reuse ECMS `otp-policy.ts`)

| Action | Per phone or identifier | Per IP |
|---|---|---|
| OTP send (register, forgot password, add phone) | 1 per 60 s, 3 per 15 min, 6 per day | 20 per hour |
| OTP verify | 5 per code (Odoo also enforces this) | 30 per hour |
| Login | 5 per 15 min, then a 15-min lock with the same generic message | 30 per 15 min |
| Activation code | 5 per hour per account | 20 per day |
| Registration start | — | 10 per hour |
| Admin login (password + code) | 5 per 15 min per email, then a 15-min lock | 20 per 15 min |

A **Turnstile challenge** comes before every OTP send and after 3 failed logins.

**Other controls**
- **Enumeration:** one message for "no account" and "wrong password", and similar response times (constant-time path).
- **IDOR:** `moodle_user_id`, `device_token` and `registration_token` come only from the session. Request bodies are validated with zod `.strict()`, so unknown fields are rejected.
- **Odoo call allowlist:** the BFF can call only the callnames listed in 02. That is the allowlist the gateway lacks.
- **CSRF:** SameSite=Lax + required `X-Exam: 1` header + Origin must equal `https://exam.tadreb.live` on every non-GET (reuse ECMS `assertSameOriginApiCall`).
- **Question HTML:** rendered in a container after DOMPurify with an allowlist of form elements. `<script>`, inline handlers and `javascript:` URLs are removed. Every Moodle file URL is rewritten to `/api/files/...`. The BFF adds the token server-side and streams the file, allowing only the Moodle host (no SSRF). The app does the same rewrite with the token in the URL (`APP/src/core/singletons/url.ts:653-678`); the web must not.
- **Headers (Caddy):**
  - `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload` (after a staging soak);
  - `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera, microphone and geolocation off);
  - `frame-ancestors 'none'`.
- **CSP** (nonce-based, report-only for 2 weeks, then enforced):
  - `default-src 'self'`
  - `script-src 'self' 'nonce-…' https://www.googletagmanager.com https://connect.facebook.net https://analytics.tiktok.com https://challenges.cloudflare.com`
  - `connect-src 'self'` plus the GA4, Meta and TikTok collection hosts
  - `img-src 'self' data:` plus the CDN host and the pixel hosts
  - `frame-src https://challenges.cloudflare.com`
  - `object-src 'none'; base-uri 'self'`
  - `form-action 'self'` plus the payment hosts (hosted checkout)
- **Webhooks:** none in the MVP (payments are polled). If an Odoo→BFF callback is added: HMAC-SHA256 over `ts.body`, ±300 s window, dedupe on `event_id` (ECMS `callback.ts` pattern).
- **Secrets:** see 00 §6. Encryption key for tokens at rest: AES-256-GCM from the environment, rotatable via a key id prefix.
- **Supply chain:** `npm ci` with lockfile, `npm audit` in CI, Dependabot or Renovate, pinned Node (`.nvmrc`).
- **Logging hygiene:** never log a password, OTP, token, full phone or card data. Phones are logged masked (`+20 10x xxx x123`).
- **Tests:** an automated security suite in CI covering IDOR on every route, CSRF, rate limits and CSP. A one-off external penetration test before the public launch.

## 4. Performance targets (target)

| Surface | Metric | Target |
|---|---|---|
| Public pages | LCP p75 (4G mobile) | < 2.5 s |
| Public pages | INP p75 / CLS | < 200 ms / < 0.1 |
| Public pages | TTFB (cached) | < 200 ms |
| Public pages | JS shipped | < 50 KB gz (site-kit is HTML-first) |
| Portal SPA | Initial JS for `/learn` | < 300 KB gz, lazy routes |
| BFF | Added latency over the upstream call | p95 < 50 ms |
| BFF | Non-exam API total (Odoo-bound) | p95 < 800 ms |
| Exam | Autosave (`save_attempt`) | p95 < 1 s at peak |
| Exam | Page fetch (`get_attempt_data`) | p95 < 1.5 s at peak |
| Exam | Submit (`process_attempt`) | p95 < 3 s at peak |
| Availability | Monthly | 99.5%, with a **change freeze during scheduled exam windows** |

## 5. Exam-peak load

**The web adds no load per student beyond the app.** A student taking an exam makes the same Moodle web-service calls on either channel. Peak load comes from **how many students are in an exam at the same moment**, whichever channel they use. Moodle (PHP workers and DB) stays the bottleneck, as it is today.

Model for N concurrent attempts (N = owner's number, 00 V8):
- **Steady state:** about 1 autosave per `autosaveperiod` (60 s default, `MDL/mod/quiz/settings.php:92-93`) + about 1 page fetch per minute. That is ≈ **N / 30 requests per second** to Moodle.
- **Start spike:** N × (`start_attempt` + `get_attempt_access_information` + `get_attempt_data`) within about 2 minutes.
- **Deadline spike (worst):** N × `process_attempt` (with grading) within the last 60 s, plus late-submit protection.
- **BFF:** one Node process handles thousands of RPS of proxy work. Its sessions are one indexed Postgres lookup per request (cached in memory for 30 s).

**Load test (M7):**
- Run k6 against **staging** Moodle + BFF at **2 × N** with the three phases above.
- **Pass:** the §4 exam targets are met and Moodle 5xx stays < 0.1%.
- **If it fails,** fix it in Moodle capacity (PHP-FPM workers, DB) or stagger exam starts. Not in the BFF.

## 6. Caching

| Data | Where | TTL | Notes |
|---|---|---|---|
| Public pages HTML | site-kit memory + `Cache-Control: public, max-age=60, stale-while-revalidate=600` | 60 s | Purged by a catalog version stamp |
| Static assets | DO Spaces CDN | 1 year, `immutable` | Hashed file names |
| Web catalog + public prices (`get_web_catalog`) | BFF memory | 60 s | **Serve stale up to 24 h if Odoo is down** |
| Personal prices (`get_courses_subscription_info`) | BFF, per session | 5 min | Cleared on payment |
| Session row | BFF memory | 30 s | Postgres is the source |
| Cart, payment, attempt data, review | **never cached** | — | — |

## 7. Privacy

- **Law.** Egypt Personal Data Protection Law No. 151 of 2020 and its executive regulations. Use ECMS `docs/PRIVACY.md` as the base for the privacy and cookie policy pages.
- **Minors.** Registration collects parent information (step 7), so many students are minors. Rules that follow:
  - Marketing pixels and CAPI run **only after marketing consent**.
  - Identifiers sent to Meta or TikTok are only SHA-256-hashed normalised phone and email, plus click ids, and only with that consent.
  - No course or exam result data goes to ad platforms.
  - Whether a parent's consent is needed under 18 is an **open question for legal** (07, Q-P1-9).
- **Data minimisation.**
  - The BFF stores no profile data; Odoo stays the system of record.
  - Attribution rows are deleted once written to Odoo, or after 90 days.
  - Session rows are deleted 30 days after expiry. Audit rows are kept 1 year.
- **Subject requests** (access, delete) are handled in Odoo, which holds the data.

## 8. Accessibility

- **Bar:** WCAG 2.2 AA on public pages and the portal.
- **Arabic:** RTL mirroring via the Taiga/ECMS setup; `lang`/`dir` set per page.
- **Forms:** keyboard-only paths for every flow; visible focus; errors linked with `aria-describedby`; 44 px touch targets; 200% zoom without loss.
- **Contrast:** brand red `#dc0022` on white passes AA for normal text. Check it on the dark theme.
- **Exam player:**
  - The timer announces 10, 5 and 1 minute left via `aria-live="polite"`. Time is never shown only by colour.
  - The question HTML keeps Moodle's labels.
  - Extra time for students who need it is set in Moodle (user overrides), not in the web.
- **Checks:** axe in Playwright on every page in CI, plus a manual screen-reader pass (NVDA + TalkBack) before launch.

## 9. Observability

- **Logs:** JSON with request id, route, status, duration, upstream (Odoo callname or Moodle function), upstream duration, and session hash. Redaction rules per §3. Kept 30 days.
- **Metrics** (from logs or a `/metrics` endpoint):
  - rate, errors and latency per route and per upstream function;
  - Odoo error-envelope count by `error_key`;
  - payment-poll outcome counts;
  - outbox backlog and age;
  - active attempts.
- **Alerts:**
  - 5xx > 2% for 5 min;
  - upstream errors > 5% for 5 min;
  - health check failing for 2 min;
  - outbox backlog > 1,000 or oldest > 15 min;
  - disk > 80%.
- **Health:** `/api/health` (process up) and `/api/ready` (DB + Odoo + Moodle reachable). External uptime check every minute.
- **Audit table:** login, registration complete, payment init, attempt submit. Each row: who (account and Moodle ids), when, IP hash, result.

## 10. Backup and disaster recovery

| What | How | RPO / RTO (target) |
|---|---|---|
| BFF PostgreSQL (sessions, outbox, attribution, audit) | Nightly `pg_dump` to Spaces (ECMS `deploy/ecms-backup.sh` pattern). Keep 14 daily + 8 weekly. Restore drill before launch, then quarterly. | 24 h / 4 h. Losing sessions only means everyone logs in again. |
| App VPS | Rebuilt from the repo + a release artefact + `/etc/exam/api.env` from the vault. Runbook in `docs/ops`. | — / 2 h |
| Spaces | Bucket versioning on the backup prefix; lifecycle rule 90 days | — |
| Odoo and Moodle (the real data) | **Outside this project.** Verify that backups and restore drills exist (07, Q-P1-10). | Owner's existing targets |
