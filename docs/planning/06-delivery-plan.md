# 06 — Delivery plan

> Milestones with acceptance criteria, task breakdown, test strategy, backfill, rollout and rollback, and the risk register. Effort assumes **2 full-stack developers** (Angular + NestJS), **1 Odoo developer at about 50%**, and QA at about 30%. Estimates are planning numbers, not commitments.

## 1. Milestones

```mermaid
gantt
  dateFormat  YYYY-MM-DD
  axisFormat  W%W
  section Odoo / Moodle
  M0 security fixes            :m0, 2027-01-04, 15d
  mf_lms_exam_web module       :odm, after m0, 7d
  section Web
  M1 foundations               :m1, 2027-01-04, 10d
  M3 website + admin site      :m3, after m1, 20d
  M2 identity                  :m2, after m3, 13d
  M4 cart + payments           :m4, after m2, 10d
  M5 exam player               :m5, after m3, 15d
  M6 tracking + consent        :m6, after m4, 5d
  M7 hardening + launch        :m7, after m5, 10d
```

*The dates are placeholders from a notional 4 January 2027 start, to show order and overlap only. **MVP calendar estimate: about 13–15 weeks** from M1 start to public launch (was 11–13 before the admin site and editable website were added).*

**Order changed 2026-12-03 (owner):** the professional public website and the admin site come first (M3), then the rest of M2.
- **Done so far:** M1 (merged); from M2, login, the account picker, forgot password and the account page (PR #2).
- **Still to do in M2:** registration (9 steps) and the profile, after M3.

| Milestone | Scope | Acceptance criteria | Effort |
|---|---|---|---|
| **M0** Security fixes + production facts | S1–S8 in Odoo and MS1–MS3 in Moodle (05 §2); answers to 00 V1–V9 | Each fix has a regression test. The app's flows (register, login, forgot password, buy, quiz) pass on staging with the **unchanged app protocol**. S3 runs in log-only mode with the measured gap reported. | M (Odoo dev, about 3 wk) |
| **M1** Foundations | Repo layout (03, D8); copy the ECMS modules with provenance; NestJS BFF skeleton; `OdooClient` (`/api/call`, callname allowlist, in-doubt handling); `MoodleClient` (REST + `token.php` + file proxy); session store; CSRF; rate limits; Caddy + systemd + `deploy.sh`; CI (lint, types, unit, build); staging deploy | `/api/health` and `/api/ready` green on staging. `deploy.sh` deploys and **rolls back** on a failed health check. CI is required on `main`. | M (2 wk) |
| **M2** Identity | Registration 9 steps, OTP with Turnstile, login, multi-account, forgot password, change password, phones (after S3/S4), profile, logout; web device class if V1 = on | A web-registered student logs into the **app** (and vice-versa) with the same phone and password. Odoo shows **one** `mf.lms.account` and one login row. Rate limits and the generic error are proven by tests. | M (2.5 wk) |
| **M3** Public website + admin site | Admin accounts (password + TOTP) and the admin SPA; ECMS CMS copied for one site (pages, header/footer, media, preview, publish, history); site server at `/`; chosen courses (`web_course`) with a `courses` block and course pages; `get_web_catalog` in `mf_lms_exam_web`; first Arabic/English content; JSON-LD, sitemap, OpenGraph | exam.tadreb.live opens on the website; "Log in" leads to `/learn/login`. An admin needs password + authenticator code; every publish and course change is in `admin_audit`. A published page change and a course chosen or removed show on the site within 60 s; an unchosen course gives 404 on page and API. Public prices equal Odoo's online subscription lines. Lighthouse SEO ≥ 95 and performance ≥ 90 (mobile) on the home page and a course page. | L (about 4 wk web + 3 days Odoo) |
| **M4** Cart + payments | Cart, checkout, Fawry hosted, refcode, wallet, activation codes, allowlisted `return_url`, polling, "activating…" state, My purchases | Each MVP rail on staging (provider sandbox) produces the same Odoo cart, receipt and Moodle enrolment as the app. Double-clicking Pay never creates two payments. After `paid` the course shows in My courses on the web, and in the app after a pull-to-refresh. | M (2 wk) |
| **M5** Exam player | Quiz list, preflight/password, start/resume, server-time timer, autosave, navigation, submit, time-up, out-of-sequence retry, review, file proxy, "take in app" card, watermark | An attempt started on the web continues in the app with the same answers (and the reverse). Time-up on the web submits before `timeclose + graceperiodmin`. All supported qtypes pass a fixture quiz. An unsupported or app-only quiz cannot be started on the web. | L (3 wk) |
| **M6** Tracking + consent | Consent banner; GA4; Meta Pixel + CAPI via the outbox (dedupe `event_id`); UTM/click-id first-touch; attribution written to Odoo at registration | In Meta Events Manager a test purchase shows once (browser + server deduplicated). GA4 shows the funnel `view_item → sign_up → begin_checkout → purchase`. The UTM appears on the Odoo account. Nothing fires before consent. | S (1 wk) |
| **M7** Hardening + launch | Load test at 2×N; CSP enforce; axe + screen-reader pass; external pen-test; backups + restore drill; runbooks; staged rollout (§5) | 05 §4 targets met. Pen-test has no open high or critical findings. Restore drill done. Rollback rehearsed. | M (2 wk) |

## 2. Task breakdown

### M0: Odoo and Moodle (Odoo developer)
1. Read the production values for V1–V9 (owner gives access, or reads them out).
2. S1: reset `otp_verified` on phone change; check at completion. Test: change phone after OTP → completion refused.
3. S2: existing-session response without a token; test with the app's signup screen on staging.
4. S3: record `device_token → account` at login, registration complete and forgot-password reset; enforce on user-scoped handlers behind `ir.config_parameter` `mf_lms.identity_enforce` = `log` | `enforce`.
5. S4: encrypted add-phone token; salted OTP hash; server-side attempt counter.
6. S5: random HMAC secret parameter; switch all four token types to it.
7. S6: throttle model (per identifier and per IP, sliding window) on login, change password, coupon and OTP verify.
8. S7: hash app passwords (with migration); `groups=` on `moodle_user_password`.
9. Moodle MS1–MS3 (bubblesheet ownership, `local_odoo` grant and redirect, config checks), committed to the Custommodules repo **with a deploy step added to `bin/mf`**.
10. App regression on staging: the scripted "app simulator" (§3) + manual app run.

### M1: foundations
1. Workspace: `apps/api` (NestJS), `apps/web` (Angular), `apps/site` (site-kit), `packages/shared`.
2. Copy from ECMS with a provenance header: cookies/CSRF, throttler guard, zod pipe/errors, Odoo client pattern, site-kit, Taiga/tokens/i18n shell, deploy units and scripts.
3. `OdooClient`:
   - typed calls for the callnames in 02, the only callnames allowed;
   - adds keys, `device_token`, `platform: ''` (the app's browser value, `APP/src/core/services/odoo-api.ts` `odooPlatform`), `lang`, `schema_version`;
   - an error envelope after a write = "in doubt", so re-read before any retry (01 §B.1).
4. `MoodleClient`: `token.php`, REST with `moodlewsrestformat=json`, `invalidtoken` → session end, file proxy with host allowlist.
5. Sessions (Drizzle schema: session, idempotency_key, tracking_outbox, attribution, audit) + encryption helper.
6. Rate-limit table (§3 of 05), Turnstile verification.
7. Caddy site (headers, CSP report-only), systemd units, `/etc/exam/api.env` template, `deploy.sh`, backup timer.
8. GitHub Actions: lint, typecheck, unit, build, Playwright smoke on PRs.

### M2: identity
1. Registration step pages (9) with the app's validation rules and messages; libphonenumber-js phone field (default EG).
2. Turnstile + OTP send/resend timers (60 s client cooldown, as in the app).
3. Login, multi-account picker, generic error, lockout UI.
4. Forgot password (4 steps).
5. Account page: profile (Moodle `update_own_profile`), avatar, phones, change password.
6. Device class handling: `device_id` with `platform: ''` and a browser payload (no `isVirtual`, no uuid: Odoo `_payload_is_web`), web-bind OTP screen (if V1 = on; Odoo part in `mf_lms_exam_web`).
7. Tests: unit (validators), contract (each callname against staging), E2E (register → login on web → login via app simulator).

### M3: public website and admin site (reordered and widened 2026-12-03)
1. **Admin foundations:**
   - `admin_user` and `admin_audit` tables;
   - password + TOTP, and `npm run admin -- create|reset <email>` (copied from ECMS Pro);
   - an admin session cookie on the admin host only, with per-IP and per-email login limits;
   - `apps/admin` shell (Taiga, ar/en, RTL);
   - Caddy site block for admin.exam.tadreb.live.
2. **CMS copy (03, D10):**
   - shared block catalog, pages and globals services, publish check, version history, preview tokens, media library;
   - site server process (`exam-site.service`, :3101) with snapshot store, HTML cache and purge on publish;
   - the editor and its screens in `apps/admin`;
   - Drizzle tables and migration;
   - provenance headers on every copied file.
3. **Courses (03, D4):**
   - `web_course` table;
   - admin course picker from `get_web_catalog` (manual Moodle id until it ships);
   - `courses` block and course page type (JSON-LD `Course` + `Offer`);
   - one BFF check, "is this course chosen and published", that every later route (cart, My courses, exam player) calls.
4. **Odoo `mf_lms_exam_web` v1:**
   - `process_get_web_catalog`, read-only, reusing `_cs_serialize_price`;
   - tests run with `--test-tags` on `m0_lms_test`;
   - added to the BFF's callname allowlist.
5. **First content:**
   - home, about, contact, FAQ, 404 and 500 pages in Arabic and English, written by the team and reviewed by the owner;
   - header, footer, SEO defaults, sitemap, canonical, hreflang, OpenGraph.
6. **Tests:**
   - ECMS's pure tests that come with the copied files (blocks, html, richtext, seo, site server, hostile content, image checks);
   - admin login and TOTP integration tests;
   - a test that an unchosen course is refused on each route.

### M4: cart and payments
1. Odoo `mf_lms_exam_web`: allowlisted `return_url` parameter passed to the hosted rails (Fawry hosted, OPay); tests.
2. BFF: cart routes, method filter (no server-side PAN), idempotency key store, pay init, status poll (5 s cache), return page.
3. UI: course purchase options (months, group), cart, method picker, refcode screen (copy, share), polling screen, "activating…", My purchases.
4. Activation code page with limits.
5. Sandbox runs for each rail; refund behaviour documented (Odoo marks the cart only).

### M5: exam player
1. Quiz list and info; required-qtypes and app-only gate.
2. Preflight form; password kept in the session per attempt.
3. Player: HTML sanitiser + file URL rewrite; form serialiser that keeps `:sequencecheck`; page navigation; summary.
4. Timer: server `endtime` − server now (from response headers or `local_mediafish_odoo_get_server_time`); visible from start; aria-live alerts.
5. Autosave on `autosaveperiod` + on blur and `visibilitychange`; save-error banner with retry.
6. Submit / time-up flow (call `get_attempt_data` first; then `process_attempt`); out-of-sequence retry once.
7. Review page per Moodle review options.
8. Watermark overlay; copy and context-menu deterrents.
9. Fixture quiz on staging with every supported qtype; cross-channel tests.

### M6: tracking and consent
1. Consent banner (essential / analytics / marketing), stored first-party.
2. First-touch capture of UTM and `fbclid`/`gclid`/`ttclid` into the `attribution` table; passed as `attribution` at `registration_complete` (`mf_lms_exam_web`).
3. GA4 events; Meta Pixel; outbox worker → Meta CAPI with `event_id` shared with the Pixel; retries with backoff.
4. Verification in Meta Test Events and GA4 DebugView.

### M7: hardening and launch
1. k6 scenarios (start spike, steady, deadline spike) on staging at 2×N.
2. CSP to enforce; HSTS.
3. axe in CI; manual screen-reader pass.
4. External pen-test; fix highs.
5. Backup restore drill; runbooks (deploy, rollback, Odoo down, Moodle down, payment stuck, OTP provider down).
6. Rollout steps (§5).

## 3. Test strategy

| Layer | Tool | What |
|---|---|---|
| Unit | Vitest | Validators, phone normalisation, form serialiser, timer maths, rate limiter, idempotency, CSP builder |
| Contract | Vitest + staging | Each allowed Odoo callname and Moodle function: request shape, success, and the error envelopes we map. Runs nightly on staging. |
| E2E | Playwright | Register, login (single and multi-account), forgot password, buy (each rail, sandbox), take quiz (each qtype), time-up, resume. In Arabic and English, desktop and mobile viewport. |
| Cross-channel | **App simulator** (a test script that speaks the app's exact protocol from 01 §A: same keys, `device_token`, payloads) + a manual run of the real app | Account parity, cart parity, attempt resume both ways. The real app cannot be pointed at staging without a build change, which the hard rule forbids. A **production smoke test with a test account** is needed at launch (07, Q-P0-6). |
| Odoo | Odoo `TransactionCase` / `HttpCase` | M0 fixes, `mf_lms_exam_web` |
| Moodle | PHPUnit | M0 plugin fixes |
| Security | CI suite + external pen-test | IDOR per route, CSRF, rate limits, CSP, headers |
| Accessibility | axe-core in Playwright; manual NVDA/TalkBack | WCAG 2.2 AA |
| Load | k6 | 05 §5 |

## 4. Backfill and data migration

- **Accounts: none needed.** The web uses the same `mf.mobile_app` record, so every existing student logs in with their current phone and password on day one.
- **Catalog:** the new Odoo fields default to **unpublished**. Staff publish the launch set by hand in M3. This is content work, not migration.
- **Attribution:** no history. Fields are empty for existing accounts.
- **S7 password hashing:** a one-time Odoo migration hashes existing plaintext app passwords, in a module upgrade with a dry-run count first. Rollback is the restored DB snapshot, so **take a snapshot before the upgrade**.

## 5. Rollout and rollback

**Rollout**
1. **Staging complete:** all milestone acceptance criteria met.
2. **Dark launch (production):** deploy behind an IP allowlist or basic auth, with `noindex`. Staff run every flow with real accounts and real low-value payments.
3. **Soft launch:** remove the gate but keep `noindex` and run no ads. Invite one cohort (for example one course's students) by WhatsApp. Watch metrics and support tickets for 1 week.
4. **Public launch:** allow indexing and submit the sitemap; start campaigns. **Exams in the first 2 weeks get the "app only" flag unless the owner opts them in.**

**Kill switches** (BFF environment flags, applied by restart, no deploy):
- `REGISTRATION_ENABLED`, `PAYMENTS_ENABLED`, `EXAMS_ENABLED`;
- each shows a friendly "use the app for now" message.

**Rollback**

| Layer | How | Notes |
|---|---|---|
| BFF / site / SPA | `deploy.sh rollback` to the previous release | About 1 min |
| Odoo `mf_lms_exam_web` | Additive fields and endpoints, so leave it installed. Turn off `return_url` honouring with an `ir.config_parameter`. | Never uninstall in a hurry (that drops data) |
| M0 fixes | Each behind an `ir.config_parameter` (`log` / `enforce`), or a module downgrade from the git tag | S7 rollback = DB snapshot |
| Moodle fixes | Revert the plugin version via `bin/mf` | — |

## 6. Risk register

| ID | Risk | L | I | Mitigation | Owner |
|---|---|---|---|---|---|
| R1 | **Account-takeover chain (S3+S4) exploited** once the marketing launch raises attention | M | H | M0 before public launch; S3 enforce mode | Odoo dev |
| R2 | M0 fixes break the unchanged app (S2/S3 response handling) | M | H | Log-only first; app-simulator + manual app regression on staging; parameter flags for quick revert | Odoo dev + QA |
| R3 | **Web login evicts the phone binding** (if binding on) and rotates the Moodle password | M (unknown V1) | H | Verify V1 first; `web` device class; no rotation on web bind | Odoo dev |
| R4 | SMS/WhatsApp cost abuse through the web OTP | H | M | Turnstile, per-phone/IP/day limits, spend alerts at the provider | Web dev |
| R5 | Lost answers at the deadline (clock skew, `process_attempt` skips expiry handling) | M | H | Server-time timer; submit at T−10 s; `get_attempt_data` before submit; tests at the boundary | Web dev |
| R6 | Exam content leaked via screenshots on the web | H | M | Watermark; app-only flag; Moodle randomisation; owner accepts the residual risk | Owner |
| R7 | Moodle capacity at exam peaks (more students once the web opens) | M | H | Load test at 2×N; stagger starts; scale PHP-FPM/DB before launch | Ops |
| R8 | Shared Moodle token revoked by an app action, logging the web out | M | L | Treat `invalidtoken` as a normal re-login; document it | Web dev |
| R9 | Payment return lands on an Odoo page (if the `return_url` change slips) | L | M | Fallback D5-B (new tab + poll) | Web dev |
| R10 | Course bought on the web not visible in the app (12 h cache) | H | L | "Pull down to refresh in the app" hint on the success page | Web dev |
| R11 | Odoo partial writes on error envelopes cause duplicates on retry | M | M | No blind retries; re-read before retry; idempotency keys | Web dev |
| R12 | Privacy complaint over tracking minors | M | H | Consent first; legal review (Q-P1-9); minimal CAPI data | Owner |
| R13 | Untracked Moodle plugins diverge between environments | M | M | Add every plugin to `bin/mf` (M0 task 9) | Moodle dev |
| R14 | Single BFF process is a single point of failure | L | M | systemd restart; health alerts; scale-out path documented (shared limits in Postgres) | Ops |
| R15 | Secrets leak from the plaintext credential file | M | H | Vault + rotation + `.gitignore` before M1 (00 §6) | Owner |
| R16 | Video URLs remain public (not shipped on the web, but already exposed) | H | M | Phase 3 token-gating; meanwhile guest access off (MS3 config) | Moodle dev |
