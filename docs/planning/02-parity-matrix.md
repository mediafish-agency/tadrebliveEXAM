# 02 — Parity matrix: app → web

> For every user-visible behaviour of the app: what it does today, where it lives, what it calls, what the website will do, and what that needs. Path abbreviations are the ones in [01](01-discovery-report.md).
>
> **Classification:**
> - **Reuse as-is**: the BFF calls the existing endpoint unchanged.
> - **New endpoint**: a new Odoo call handler or BFF route.
> - **New plugin/module**: a new Odoo module or Moodle plugin.
> - **N/A**: deliberately not on the web, with the reason.
>
> **Rule for every row:** the browser talks only to the BFF. The BFF adds the app keypair, the `device_token` and the `moodle_user_id` from the server-side session. It never takes them from the browser.

## 1. Identity and account

| # | App behaviour today | Source | Backend calls | Planned web behaviour | Classification | Risks |
|---|---|---|---|---|---|---|
| I1 | Device registration at boot; device token kept in secure storage and sent on every call | `APP/src/core/services/odoo-api.ts:486-588, 931-961` | Odoo `device_id` | BFF calls `device_id` once per browser session with `platform=''`, the app's own browser value (`odooPlatform()`: "never invent another value"); Odoo classifies a browser by its payload, no `isVirtual` and no uuid (`MOB/mf_mobile_app_base/models/mf_mobile_app_device.py` `_payload_is_web`); the token stays in the server-side session | Reuse as-is (+ new `web` class if V1 says binding is on, see I14) | A browser is class `mobile` today (`MOB/.../mf_mobile_app_device.py:272-329`) |
| I2 | Registration step 1 `account_signup`: phone with country picker, digit normalisation, E.164 | `APP/.../account-signup/account-signup.ts:240-409` | `registration_start`, `registration_save_step(account_signup)` | Same fields and validation (libphonenumber-js, default EG); `registration_token` kept in the server-side session, not in `localStorage` | Reuse as-is | S1/S2 (session hijack, phone swap) must be fixed in M0 |
| I3 | Step 2 OTP: 60 s client cooldown, 6 digits, SMS→WhatsApp for +20 | `account-otp-verify.ts:39-43`; `REG:1546-1582, 1746-1775` | `registration_send_otp`, `registration_verify_otp` | Same; plus BFF rate limits per phone and per IP, and Turnstile before every send | Reuse as-is + BFF limits | **SMS pumping** from a scripted browser; Odoo has only a 60 s floor |
| I4 | Step 3 password setup | `registration.ts:520-745` | `registration_save_step(password_setup)` | Same rules and messages | Reuse as-is | — |
| I5 | Steps 4–7: account info, address, education, parent | `registration.ts`; `mf_registration_session.py:17-27` | `registration_save_step(...)` | Same forms in the ECMS UI; lookup lists come from the same calls | Reuse as-is | Lookup endpoints must be listed in the BFF allowlist |
| I6 | Step 8 profile image (optional) | `mf_registration_session.py:669+` | `registration_save_step(user_image)` | File input with client-side resize; BFF checks size and type | Reuse as-is | Upload abuse → size limit in the BFF |
| I7 | Step 9 more contact (optional), then `registration_complete` → auto-login | `account-more-contact.ts:900-929`; `REG:2194-2390` | `registration_complete` → Moodle `login/token.php` | Same; the BFF does the token exchange and creates the session | Reuse as-is | Moodle failure → 502 with an account committed without a Moodle link (`REG:2287-2390`); show a "contact support" state |
| I8 | Login with phone, email or account number + password | `credentials.ts:425-454, 628-702` | `resolve_moodle_credentials` → `login/token.php` (`moodle_mobile_app`) | Same form. The BFF does both calls; the Moodle password never reaches the browser | Reuse as-is | Enumeration (404 vs 401) and no throttle (S6) → BFF gives one uniform error and rate-limits |
| I9 | Several accounts on one phone → pick one | `REG:425-460` | `resolve_moodle_credentials` → `multi_account_required` → `finalize_moodle_credentials` | Same picker; the selection token stays server-side | Reuse as-is | 5-min selection token expiry; handle it gracefully |
| I10 | Forgot password: phone list, OTP, reset, auto-login | `forgot-password.ts:204-327`; `REG:3040-3104, 3610-3757` | `forgot_password_start/_phones/_send_otp/_verify_otp/_reset` | Same flow; `fp_token` stays server-side | Reuse as-is + BFF limits | HMAC keys from `database.uuid` (S5) |
| I11 | Change password | `change-password.ts:108-112` | `change_password` | Same; `moodle_user_id` taken from the session | Reuse as-is | The Moodle password rotates, so the BFF must re-mint the token |
| I12 | My phones list / add phone | `account-phones.ts:120-170` | `account_phones`, `account_add_phone_send_otp/_verify` | Same, with identity from the session | Reuse as-is **after M0 fix** | S3/S4 account-takeover chain; must be fixed first |
| I13 | Profile edit: name, city, country, address, avatar | `about.ts:252-318, 390, 422-426` | Moodle `local_mediafish_odoo_update_own_profile`; Odoo `update_profile_image` | Same calls through the BFF | Reuse as-is | — |
| I14 | Device binding: one active device per class; move needs OTP and allowance; rotates the Moodle password | `DEV:413-553, 816` | `device_change_send_otp`, `device_change_verify_otp` | **If binding is on:** a new `web` device class so a web login does not evict the phone. First web bind needs an OTP; no password rotation. **If off:** nothing to do | New module change (small, in `mf_lms_exam_web`), conditional on V1 | Rotating the password logs other channels out only if `passwordchangetokendeletion=1` (V2) |
| I15 | Logout | upstream `CoreSites.logout` | none in Odoo | Destroy the BFF session only. **Never revoke the shared Moodle token** (the app uses it) | New BFF route | Revoking the token would log the student out of the app |
| I16 | Session lifetime: the Moodle token lasts 84 days; the app stays logged in | `MDL/lib/external/classes/util.php:403-424` | — | 30-day sliding web session, 12 h idle timeout during exams; re-mint the token on `invalidtoken` | New BFF logic | — |

## 2. Catalog and content

| # | App behaviour today | Source | Backend calls | Planned web behaviour | Classification | Risks |
|---|---|---|---|---|---|---|
| C1 | Browse categories (all Moodle categories the user can see) | `categories.ts:143,175` | `core_course_get_categories` | **Curated:** only courses chosen at admin.exam.tadreb.live, grouped on the site's pages by the editor (03, D4, D10) | BFF/admin only (`web_course` table) | A course renamed or deleted in Moodle → keyed by Moodle id; the admin site flags chosen courses that no longer exist |
| C2 | Course list in a category | `list.ts:205-210`; `courses.ts:147,508` | `core_course_get_courses_by_field` | Only chosen and published courses; public server-rendered pages with JSON-LD `Course` | BFF/admin only (slug, texts and SEO fields in `web_course`) | — |
| C3 | Course prices in lists (per student, batched) | `course-prices.ts:27-179`; `CS:317-410` | `get_courses_subscription_info` | **Anonymous visitors:** public base prices from a new endpoint. **Logged in:** same per-student call as the app | **New endpoint** `get_web_catalog` (read-only, in `mf_lms_exam_web`) + reuse | Public price ≠ personal price for fees-gated courses → label "from" |
| C4 | Course detail with purchase options | `purchase-options.ts:81` | `get_course_subscription_info` | Same, per student, after login | Reuse as-is | — |
| C5 | My courses (enrolled) | `courses.ts:922` | `core_enrol_get_users_courses` | Same; refreshed after every payment (the app caches it for 12 h) | Reuse as-is | Cross-channel: the app may not show a web purchase until pull-to-refresh |
| C6 | Course contents (sections, modules) | upstream course feature | `core_course_get_contents` | MVP shows **quizzes only** (exam site). Other module types link to the app | Reuse as-is | — |
| C7 | Videos (`mod_video`, PeerTube iframe) | `APP/src/addons/mod/video/services/video.ts:44-65` | `mod_video_get_videos_by_courses` | **N/A in MVP.** Phase 3 only with PeerTube token-gating | N/A → later a new Moodle plugin change | The embed URLs are already permanent and public (01 §C.3) |
| C8 | Sliders, sponsored posts, feed config | `sliders.ts:103`; `mediafish-sponsored.ts:136` | `list_sliders`, `list_sponsored_posts`, `get_feed_config` | Phase 2: reuse sliders as homepage banners | Reuse as-is (Phase 2) | — |
| C9 | Push notifications | `pushnotifications.ts:673` | `core_user_add_user_device` | **N/A.** Web push is not in scope; email/WhatsApp from Odoo covers reminders | N/A | — |
| C10 | Deep links (`tadreblive://`) | `config.xml` | — | Phase 2 "Open in app" buttons use the custom scheme with a store fallback | N/A in MVP | No universal links in the app, and the app cannot be changed |

## 3. Commerce

| # | App behaviour today | Source | Backend calls | Planned web behaviour | Classification | Risks |
|---|---|---|---|---|---|---|
| P1 | Cart summary, add/remove line, quantity = months | `cart-helper.ts:62-101`; `cart.ts:510-553` | `get_cart_summary`, `add_cart_line`, `update_cart_line`, `remove_cart_line` | Same calls; the **same cart** as the app (same `mf.mobile_app`) | Reuse as-is | A cart edited on two channels at once → always re-read the summary |
| P2 | Checkout (read-only) and payment-method list | `cart.ts:636-668` | `checkout_cart`, `select_payment_method` | Same; the BFF filters out methods not allowed on the web (server-side PAN) | Reuse as-is + BFF filter | — |
| P3 | Card (Fawry hosted `express_checkout`) in the InAppBrowser | `pay-card.ts:569-651` | `init_cart_payment` | Full-page redirect to the hosted page; return to the site via an **allowlisted `return_url`**; then poll | Reuse + **new**: Odoo honours an allowlisted `return_url` (in `mf_lms_exam_web`) | Today providers land on Odoo `/payment/status` (`PAY:257`) |
| P4 | Card native (Fawry `server_side`, card data via Odoo) | `payable_rail.py:124-163` | `init_cart_payment` | **N/A on the web.** Never collect card data in the website (PCI scope) | N/A | — |
| P5 | Refcode (Fawry PAYATFAWRY / OPay) | `pay-refcode.ts:40-55, 289-291` | `init_cart_payment` | Show the reference code with copy and WhatsApp-share buttons; offer "Check status" | Reuse as-is | No polling in the app → the web adds manual poll only |
| P6 | Fawry mobile wallet (R2P/QR), myFawry deep link | `payable_rail.py:258-306, 463-500` | `init_cart_payment` | Phase 2 (QR works on desktop; the deep link does not) | Reuse as-is (Phase 2) | — |
| P7 | Apple Pay via Paymob | `pay-applepay.ts:163-183` | `init_cart_payment` | Phase 2 (Safari only) | Reuse as-is (Phase 2) | `_paymob_poll_status` is not defined (`LMS/mf_lms_cart/models/payment_transaction.py:79-83`) |
| P8 | LMS wallet payment (synchronous) | `PAY:764-876` | `init_cart_payment` | Same | Reuse as-is | — |
| P9 | Poll payment status every 5 s for up to 30 min | `pay-card.ts:605-651` | `poll_cart_payment` | Same cadence, from the browser through the BFF (the BFF caches 5 s) | Reuse as-is | — |
| P10 | Idempotency key per payment attempt | `PAY:114-235` | — | The BFF generates and stores the key per (session, cart, method) so a double click cannot pay twice | Reuse + BFF logic | There is no server guard against a second payment on a new key |
| P11 | Activation code (prepaid coupon) | `activate-code.service.ts:80-100` | `activate_coupon_code` | Same; BFF throttle per account and IP (no throttle exists today, S6) | Reuse + BFF limits | Code guessing |
| P12 | Fees collection | `cart.py:47-62` | `add_cart_line` (fees) | Same | Reuse as-is | `need_fees_collections` is not checked at the payment gate (`cart.py:999-1063`) |
| P13 | Course bundle | `LMS/mf_lms_cs/models/mf_moodle_course_collection.py:93-134` | `add_cart_line` (bundle) | Phase 2 (bundle landing pages) | Reuse as-is (Phase 2) | Bundles only write receipts |
| P14 | Receipts / purchase history | `subscription-status.ts:136` | `get_course_subscription_status` | Same list on the "My purchases" page | Reuse as-is | — |
| P15 | Enrolment after payment (Odoo → Moodle, synchronous) | `mf_lms_subscription.py:815-848` | (server-side) | Nothing new; the web refreshes My courses on `paid` | Reuse as-is | Fulfilment retry runs up to 30 min → show "activating…" when `fulfilment_state` ≠ done |
| P16 | Wallet top-up, KYC | `mf_lms_cart`, KYC handlers | various | **N/A in MVP** | N/A | — |

## 4. Exams (Moodle quiz)

| # | App behaviour today | Source | Backend calls | Planned web behaviour | Classification | Risks |
|---|---|---|---|---|---|---|
| Q1 | Quiz list per course and quiz info | upstream quiz addon | `mod_quiz_get_quizzes_by_courses`, `get_quiz_access_information`, `get_user_attempts` | Same | Reuse as-is | — |
| Q2 | Required qtypes check; unsupported → "Open in browser" | `quiz.ts:771-790, 1060-1070` | `mod_quiz_get_quiz_required_qtypes` | The web player supports multichoice, truefalse, shortanswer, numerical, match, gapselect, multianswer, combined, essay **and mfaiessay**. Anything else → "Take this exam in the app" | Reuse + **new** per-quiz "app only" flag (Odoo module) | ddwtos/ddmarker need drag-and-drop UI, not in MVP |
| Q3 | Preflight (password) | `APP/src/addons/mod/quiz/accessrules/password/services/handlers/password.ts` | `start_attempt(preflightdata)` | The BFF keeps the quiz password in the session for the attempt's lifetime and resends it on every call | New BFF logic | Not in browser storage |
| Q4 | Start or continue an attempt | `quiz-helper.ts:497` | `mod_quiz_start_attempt` | Same; the same attempt resumes on either channel | Reuse as-is | — |
| Q5 | Server-time timer | `server-time-sync.ts:24-134`; `timer.ts:54` | `local_mediafish_odoo_get_server_time` | BFF returns server time in every attempt response (from the Moodle response time). Timer = server `endtime` − server now | Reuse as-is | The function is in the mobile service only; the BFF uses that service, so it works |
| Q6 | Render a page of questions | `question.ts:122-213`; `question-helper.ts` | `mod_quiz_get_attempt_data` | Render Moodle's question HTML in a sanitised container (DOMPurify; no scripts). Collect name/value pairs; **echo `:sequencecheck` exactly** | New (web player) | A slot without sequencecheck is dropped silently (`MDL/question/engine/questionusage.php:795-819`) |
| Q7 | Autosave every `autosaveperiod` | `auto-save.ts:29-239` | `mod_quiz_save_attempt` | Same cadence; plus save on page change and `visibilitychange` | Reuse as-is | — |
| Q8 | Navigate pages / summary | upstream | `get_attempt_summary` | Same | Reuse as-is | — |
| Q9 | Submit; time-up auto-submit | `player.ts:431-512, 978-985` | `mod_quiz_process_attempt` | Same. The BFF also calls `get_attempt_data` before submitting near the deadline, so `handle_if_time_expired` runs | Reuse as-is | `process_attempt` skips the expiry check (`MDL/mod/quiz/classes/external.php:1621`) |
| Q10 | Out-of-sequence retry once | `player.ts:517-541, 794-838` | `get_attempt_data` | Same: re-fetch and retry once, then show "this attempt was changed on another device" | Reuse as-is | Two channels open on the same attempt |
| Q11 | Review and grades | upstream | `mod_quiz_get_attempt_review`, `get_user_best_grade` | Same | Reuse as-is | Review options are set per quiz in Moodle |
| Q12 | mfaiessay quiz | not supported in the app | — | **Supported on the web** (essay textarea; AI grading happens server-side) | New (web player) | A mixed quiz started on the web cannot be submitted in the app |
| Q13 | Capture protection (FLAG_SECURE, iOS blackout, WDA) | `MainActivity.java:48-50` etc. | — | Not possible in a browser. Watermark overlay (name + masked phone + time), disabled copy and context menu (a deterrent only), per-quiz "app only" flag for sensitive exams | New (web) + flag in the Odoo module | Owner must accept the residual risk |
| Q14 | Bubblesheet quiz (paper) | `bubblesheetquiz/components/index/index.ts:150-152` | — | **N/A**: shown as "paper exam", not attemptable | N/A | The server exposes attempt functions with no paper-only guard (M0 hardening) |
| Q15 | Offline attempts | `quiz.ts:1593-1598` | — | **N/A**: timed quizzes are online-only on the server anyway | N/A | — |
| Q16 | Safe Exam Browser quizzes | — | — | **N/A**: SEB cannot work over web services (`MDL/mod/quiz/accessrule/seb/rule.php:299-322`) | N/A | — |

## 5. Cross-cutting

| # | App behaviour today | Planned web behaviour | Classification |
|---|---|---|---|
| X1 | Arabic/English UI (app language packs) | Transloco, Arabic RTL default, English toggle (per ECMS `docs/ARABIC-STYLE.md`) | Reuse (ECMS) |
| X2 | No analytics in the app (`analytics.ts` has no handler) | GA4 + Meta Pixel/CAPI (+ TikTok later), consent first; UTM saved to Odoo at registration | New (BFF outbox + `mf_lms_exam_web` fields) |
| X3 | Errors shown from Odoo `message` fields | Same messages (Arabic), plus one generic login error | Reuse |
| X4 | Odoo outage fallback in login | Show a maintenance page; no direct Moodle login (students do not know their Moodle password) | New (simple) |
