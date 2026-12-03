# 01 — Discovery report

> How the existing systems behave today, from read-only study of the code. Every claim cites a file and a function or line. Each of the 8 areas was studied by one agent and then checked by a second agent that tried to refute it. Where the check corrected a claim, the corrected version is the one written here.

**Path abbreviations**

| Abbrev. | Path |
|---|---|
| `APP` | `/mnt/D/Dev27/MobileApps/tadreblive/moodleapp` |
| `LMS` | `/mnt/D/Dev27/odoo19/mediafish/mediafish_lms` |
| `MOB` | `/mnt/D/Dev27/odoo19/mediafish/mediafish_mobile_apps` |
| `ACC` | `/mnt/D/Dev27/odoo19/mediafish/mediafish_accounting` |
| `MDL` | `/mnt/D/Dev27/moodle/moodle/public` |
| `CM` | `/mnt/D/Dev27/moodle/moodle/Custommodules/public` |
| `ECMS` | `/mnt/D/tadrebliveECMS-Pro` |
| `REG` | `LMS/mf_lms_api/models/mf_registration_call_handler.py` |
| `PAY` | `LMS/mf_lms_cart/models/mf_lms_cart_payment_call_handler.py` |
| `CS` | `LMS/mf_lms_api/models/mf_course_subscription_call_handler.py` |
| `DEV` | `LMS/mf_lms_api/models/mf_mobile_app_device.py` |

---

## A. The mobile app: what it does and what it calls

### A.1 Transport to Odoo
- **Endpoint and body.** Every Odoo call goes to `POST https://api.tadreb.live/api/call`. The body is JSON-RPC `{params:{publickey, callname, data}}`, and the raw app secret travels in the `Authorization` header (`APP/src/core/services/odoo-api.ts:252-262` createRequestBody, `:267-278` createHeaders, `:697` performCall).
- **The keys are not secret.** Both keys are read from `APP/moodle.config.json:78-84`, which is bundled into every app build. Anyone who downloads the app has them.
- **Device token.** At boot the app registers the device with Odoo `device_id`, keeps the returned `deviceToken` in SecureStorage, and adds it as `device_token` to every call (`odoo-api.ts:486-493, 526-588, 708-710, 931-961`; `src/core/initializers/initialize-services.ts`).
- **No Odoo session after login.** User-scoped calls identify the student only by `moodle_user_id` (`site.getUserId()`). Examples: `account-phones.ts:120-122`, `change-password.ts:108-112`, `cart.ts:777-781`.

### A.2 Registration (FR-1 reference behaviour)
- **Calls in order:** `registration_start` → `registration_save_step` per step → `registration_send_otp` / `registration_verify_otp` → `registration_complete {registration_token, password}`. Complete returns Moodle credentials and the app logs in automatically. The `registration_token` is kept in `localStorage` (`APP/src/core/features/login/services/registration.ts:306-315, 410-421, 520-745`; `account-more-contact.ts:900-929`).
- **Step order.** Set by `STEP_SEQUENCE` (`LMS/mf_lms_api/models/mf_registration_session.py:17-27`):
  1. `account_signup`
  2. `otp_verify`
  3. `password_setup`
  4. `account_information`
  5. `account_address`
  6. `education_information`
  7. `parent_information`
  8. `user_image` (optional content)
  9. `more_contact` (optional secondary mobile + email)
- **Phone input:**
  - Arabic and Persian digits are converted to Latin, non-digits stripped, and a pasted country code removed.
  - The number is validated with libphonenumber-js for the selected ISO country. The default is the Android SIM country, else EG.
  - It is sent as E.164 plus `phone_country_code` and `phone_local` (`APP/.../login/pages/account-signup/account-signup.ts:240, 249, 278, 380-390`; `credentials.ts:783-796, 898-906`).
  - **International numbers are supported**, not only Egyptian ones.
- **OTP timing:**
  - The client cooldown is 60 s (`account-otp-verify.ts:39,43`).
  - On the server: 6 digits, 10 min expiry, 5 attempts, 60 s resend floor per (dial code, number, otp_type). Each new send resets the attempt counter (`mf_registration_session.py:60-62`; `REG:24, 1575-1582`).
- **OTP channel:** Egyptian first send = SMS then WhatsApp. Resends and non-EG numbers = WhatsApp only, with providers configured per app (`REG:1746-1775`; `LMS/mf_lms_messages/models/mf_lms_messages.py:239-251` `_otp_route_channels`).

### A.3 Login
- **Two steps:**
  1. Odoo `resolve_moodle_credentials {identifier, password, mode}` returns the real Moodle username (= account number) and the stored Moodle password (`REG:425-460, 824-896` `_build_moodle_credentials_response`).
  2. The app calls Moodle `login/token.php` with service `moodle_mobile_app` (`APP/src/core/services/sites.ts:723-765`; `credentials.ts:425-454, 628-702`).
- **Several accounts on one phone.** The answer is `multi_account_required` with a selection token that lives 5 minutes; the app then calls `finalize_moodle_credentials`.
- **Forgot password** is entirely in Odoo, using HMAC step tokens: `forgot_password_start` → `_phones` → `_send_otp` → `_verify_otp` → `_reset {fp_token,new_password}`. The reset returns new Moodle credentials, and the app logs in automatically (`APP/.../login/services/forgot-password.ts:204-327`; `REG:3040-3104, 3610-3757`).
- **Profile:**
  - Name, city, country and address are written to Moodle through `local_mediafish_odoo_update_own_profile` (`CM/local/mediafish_odoo/classes/external/update_own_profile.php:56-121`).
  - The avatar goes to Moodle, then best-effort to Odoo.
  - Phones and password are changed in Odoo (`account_phones`, `account_add_phone_*`, `change_password`).
- **App limits:** one fixed site with `onlyallowlistedsites: true` and the custom URL scheme `tadreblive`. There are **no https universal links**, and **no analytics handler is implemented** (`APP/moodle.config.json`; `APP/config.xml:11,82,137-139`; `src/core/services/analytics.ts`).

### A.4 Catalog and prices
- **Catalog source.** It comes from Moodle (`core_course_get_categories`, `core_course_get_courses_by_field`, `core_enrol_get_users_courses`) (`APP/src/core/features/courses/pages/categories/categories.ts:143,175`; `services/courses.ts:147,508,931`).
- **Prices.** Odoo adds prices on top through `get_courses_subscription_info`, keyed by Moodle course id. The calls are batched in 50 ms windows and cached per session (`services/course-prices.ts:27,109-119,156-179`).
- **Which prices are returned:**
  - A course gets prices only if `enable_online_subscriptions` is set.
  - For fees-gated courses, the list narrows to paid-receipt groups **only if** the student has at least one paid group; otherwise the full list is returned (`CS:393-410, 458-497`).
- **Pricing needs a known student.** Without a resolvable `moodle_user_id`, the bulk endpoint returns **401 `invalid_user`** (`CS:369-383`). There is no anonymous price API.

### A.5 Purchase
- **Sequence:**
  1. `get_cart_summary`
  2. `add_cart_line`
  3. `checkout_cart` (read-only; the cart stays draft)
  4. `select_payment_method`
  5. `init_cart_payment` with an idempotency-key UUID
  6. `poll_cart_payment` every 5 s for up to 30 min

  Sources: `APP/src/core/features/cart/services/cart-helper.ts:62-101`; `cart.ts:510-553, 636-692`; `pages/pay-card/pay-card.ts:55-56, 605-651`.
- **Hosted pages.** Card, 3DS, hosted checkout and Apple Pay pages open in the Cordova InAppBrowser. The app closes it when it lands on an Odoo `/payment/<provider>/return|cancel|callback` or `/payment/status` URL (`pay-card.ts:569-590`; `services/payment-source.ts:473-526`).
- **Other rails.** myFawry opens externally. Refcode is fire-and-forget, with no polling (`pay-refcode/pay-refcode.ts:40-55, 289-291`).
- **Coupons** are prepaid activation codes (`activate_coupon_code`), not cart discounts. The server skips the device gate for them on purpose (`APP/.../dashboard/functions/activate-code/activate-code.service.ts:80-100`; `LMS/mf_lms_api/models/mf_activate_code_call_handler.py:45, 220-224`).
- **After payment.** `MF_CART_PAID_EVENT` refreshes only the purchase-options and subscription-status components. **Nothing invalidates the 12-hour cache of enrolled courses** (`cart.ts:864-881`; `courses/services/courses.ts:922`). A course bought on the web may not show in the app until the student pulls to refresh.

### A.6 Quiz
- **Tadreb changes in quiz code.** Compared with upstream v5.1.1, there are only three:
  - a server-time timer (`src/core/services/server-time-sync.ts`, through `local_mediafish_odoo_get_server_time`);
  - the `qtype_combined` handler;
  - the `mod_bubblesheetquiz` addon.

  Source: `git diff --stat v5.1.1 HEAD -- src/addons/mod/quiz src/addons/qtype src/addons/qbehaviour src/core/features/question`.
- **Timer.** The end time is the server-computed `endtime` from `get_attempt_access_information`. Whether the timer is shown is decided with the device clock (`player.ts:555-572`; `quiz.ts:1948-1956`).
- **Time-up.** The app sends one `mod_quiz_process_attempt` with `finishattempt=false, timeup=true` (`player.ts:978-985, 431-512`).
- **Timer sync failure.** If the server-time sync fails *after* the attempt has started, the app goes back, but the server clock keeps running (`player.ts:909, 933, 956-973`).
- **Autosave.** The app checks the form every 5 s and saves through `mod_quiz_save_attempt` after `quiz.autosaveperiod` (`classes/auto-save.ts:29, 144-180, 217-239`).
- **Out-of-sequence submit.** If the server rejects a submit as out of sequence, the app fetches the sequence checks again and retries once (`player.ts:517-541, 794-838`).
- **Question rendering.** The app parses the question HTML, strips scripts, and requires the `:sequencecheck` input. It rebuilds native inputs, or renders the original HTML, and collects answers as name/value pairs (`src/core/features/question/components/question/question.ts:122-213`; `question-helper.ts:308, 392, 468`).
- **Supported question types:** calculated (all three), combined, ddimageortext, ddmarker, ddwtos, description, essay, gapselect, match, multianswer, multichoice, numerical, ordering, randomsamatch, shortanswer, truefalse.
- **`qtype_mfaiessay` has no app handler.** In a mixed quiz the student starts a real attempt with a running timer and is only then told to "Open in browser" to submit (`quiz.ts:771-790`; `player.html:168-184`; `index.ts:243, 333-335`).
- **Bubblesheet quizzes cannot be attempted in the app.** Start is hidden and the attempt is a no-op (`src/addons/mod/bubblesheetquiz/components/index/index.ts:150-152, 267-274`).
- **Capture protection is client-only.** Android uses FLAG_SECURE, iOS a secure layer plus a blackout, Windows WDA_EXCLUDEFROMCAPTURE. **The browser build has none** (`MainActivity.java:48-50`; `cordova-plugin-moodleapp/src/ios/DeviceSecurity.m:8-31`; `desktop/src/main/capture-guard/index.ts:66-77, 472`).
- **Quiz password.** The app stores a correct quiz password in plain SQLite and replays it (`accessrules/password/services/handlers/password.ts:36-56, 89-114`).

### A.7 Video, push and other content
- **Video.** `mod_video_get_videos_by_courses` → the `embedurl` plays in an iframe (`APP/src/addons/mod/video/services/video.ts:44-65, 294-303`; `components/index/index.ts:443-469`).
- **Push.** Push is upstream Moodle (`core_user_add_user_device`); Odoo has no push code. Odoo provides sliders, sponsored posts, feed config and a WhatsApp chatbot (`mf_lms_discuss`).
- **The app's browser build stores secrets in `localStorage`.** It keeps the Moodle token, the privatetoken and the Odoo device token there through `SecureStorageMock` (`APP/src/core/features/emulator/classes/SecureStorage.ts:29-94`). This is one reason the browser build is **not** used for the website (03, decision 3).

---

## B. Odoo (mediafish_lms and mediafish_mobile_apps)

### B.1 Gateway
- **Route.** `/api/call` is `type='jsonrpc', auth='public', csrf=False, cors='*'`. It checks the app's `(public_key, secret_key)` pair and dispatches to `getattr(mf.call_handler.sudo(), 'process_'+callname)` (`MOB/mf_mobile_app_base/controllers/handel_call.py:95-166`).
- **No allowlist of callnames.** Every `process_*` method of every installed module is reachable by anyone who holds the public app keys.
- **Partial writes are committed.** Errors come back as normal return values (`handel_call.py:146-166`), so Odoo commits whatever the handler wrote before it failed. **A caller must treat an error envelope as possibly partially applied.**

### B.2 Identity model
- **Student record.** The student is `mf.lms.account`, which `_inherits` res.partner. Registration never creates `res.users` (`LMS/mf_lms_core/models/mf_lms_account.py:37-41`).
- **Login identities** are rows of `mf.lms.account.user`, with a **plaintext** `password` (`fields.Char`), scoped per `mf.mobile_app` (`LMS/mf_lms_core/models/mf_lms_account_user.py:29`; `REG:507-566`).
- **Uniqueness:**
  - A partial unique index on `mf.lms.account.phone_stored` (E.164).
  - Partial unique indexes on `mf.lms.account.user (name, mobile_app_id)` (`mf_lms_account.py:43-46, 319-324`; `LMS/mf_lms_api/models/mf_lms_account_user.py:56-87`).
  - `account_number` has **no** unique constraint (`mf_lms_account.py:66`).
- **Accounts are shared across apps.** `registration_complete` looks up an existing account by phone **across all apps** and reuses it, together with its Moodle link (Case B, `REG:2247-2330`). A website registered as its own `mf.mobile_app` would therefore get the same account and Moodle user, **but separate logins, passwords, carts and payment configuration**.
- **Moodle user creation.** Happens synchronously in `registration_complete` via `core_user_create_users`:
  - username = account number, auth `manual`;
  - a generated password that the student never sees.

  A Moodle user with the same username is reused and its password reset (`REG:2691-2859, 2946-2984`).
- **If Moodle creation fails,** the handler returns 502 and the new account is committed **without** a Moodle link (`REG:2287-2289, 2369-2390`).
- **Retries.** Moodle POSTs are not retried at the HTTP level; the retry rule covers GET, HEAD and OPTIONS only (`LMS/mf_lms_base/models/moodle_client.py:105-112`).

### B.3 Post-login identity
- **The client names the student.** Every user-scoped handler (cart, wallet, coupons, KYC, phones, change password) resolves the student from the `moodle_user_id` **the client sends**, through `mf.lms.account.moodle` (`REG:3813-3830` `_resolve_account_from_moodle_user`; `LMS/mf_lms_cart/models/mf_lms_cart_call_handler.py:664-683`).
- **Nothing proves it.** No Moodle token or session is checked.

### B.4 Device binding
- **One slot per class.** There is one active binding per `(app, account, device_class)`, and the classes are `mobile` and `windows`.
- **A browser takes the phone's slot.** A browser is classed `mobile` with `is_web=True` (`MOB/mf_mobile_app_base/models/mf_mobile_app_device.py:138-143, 234-243, 272-329`).
- **Moves.** Moving a binding needs an OTP and a remaining device-change allowance, and **rotates the student's Moodle password** (`DEV:474-512, 816`).
- **First bind.** It rotates only if the account has no binding of any class yet. Binding the second class never rotates (`DEV:459-463`).
- **When the feature does nothing:** if `device_binding_enabled` is off (`DEV:413`) or the account is exempt (`DEV:433-439`).
- **Legacy auto-move.** `device_legacy_auto_move` defaults to True. A client that omits `supports_device_change_otp` gets moved without an OTP (`LMS/mf_lms_api/models/mf_mobile_app.py:217-219`; `DEV:522-553`).
- **Production value of `device_binding_enabled`: unknown** (00, V1).

### B.5 Commerce
- **What is sold:**
  - `online_subscription`: per course, plus an optional group, priced from `online_amount` on the course's subscription line.
  - `fees_collection`.
  - `course_bundle`, which carries its own discount.

  There is no plan, category, pricelist or discount model (`LMS/mf_lms_cart/models/cart.py:47-62, 868-994`; `LMS/mf_lms_core/models/moodle_course_payment.py:81-213`; `LMS/mf_lms_cs/models/mf_moodle_course_collection.py:93-134`).
- **Quantity means months:** 1–12 for `subscribe_duration`, otherwise 1.
- **The payment gate** re-checks quantity, price drift and the renewal block, **but not `need_fees_collections`** (`LMS/mf_lms_cart/models/cart_line.py:167-213`; `cart.py:999-1063`).
- **Idempotency.** `init_cart_payment` requires an idempotency key. The fingerprint is `{cart_id, method_id, device_token}`, stored in `mf.api.idempotency` with a unique `(app, operation, key)` (`PAY:114-235`).
- **Other guards in `init_cart_payment`:** the device check (`PAY:141-145`), a block on active fixed-duration subscriptions (`PAY:153-155`), and an allowed-method check (`PAY:178-184`).
- **`metadata`.** The call accepts free-form `metadata`, passed through to the rails (`PAY:256-270`).
- **Rails** (`MOB/mf_mobile_app_payable/models/payable_rail.py:25-38, 124-163`; grep finds no Kashier in the LMS or mobile code):

  | Rail | Provider and mode |
  |---|---|
  | creditcard | Fawry: hosted `express_checkout` or native `server_side`. **Native means card data passes through Odoo (PCI scope).** |
  | refcode | Fawry PAYATFAWRY or OPay |
  | Fawry mobile wallet, myFawry | Fawry |
  | Apple Pay | Paymob |
  | LMS wallet | internal |
  | Kashier | not wired to the LMS cart |
- **`return_url` is ignored.** It is read but never passed to the rails, so providers return to Odoo `/payment/status` or `/payment/fawry/return` (`PAY:257`; `ACC/mf_payment_fawry/models/payment_transaction.py:502-595`).
- **Webhooks:**
  - Fawry verifies a SHA-256 signature in constant time and checks the amount.
  - OPay's callback signature is advisory; a status query decides.
  - Paymob settles through core HMAC-SHA512 routes.

  Sources: `ACC/mf_payment_fawry/models/payment_transaction.py:272-309, 784-871`; `ACC/mf_payment_opay/controllers/main.py`.
- **Settlement** runs synchronously: row lock → receipt (`out_receipt`) → payment → fulfilment. Paid and refunded carts are never downgraded (`MOB/mf_mobile_app_cart/models/cart.py:470-548, 714-738`).
- **Fulfilment:**
  - Calls `enrol_manual_enrol_users` with **roleid hard-coded to 5**, timestart/timeend, plus `core_group_add_group_members` (`LMS/mf_lms_subscriptions/models/mf_lms_subscription.py:815-848`).
  - A failure is retried every 5 min, up to 6 attempts (`MOB/mf_mobile_app_cart/models/cart.py:632, 667-708`).
  - **No unenrol is ever called.**
  - Expiry is an Odoo cron; Moodle cuts access through `timeend` (23:59:59 UTC) (`mf_lms_subscription.py:420-462, 770-781`).
  - **Refunds only mark the cart refunded** (`MOB/mf_mobile_app_cart/models/cart.py:761-763`).
- **Scoping.** Carts, idempotency and services are scoped per `mf.mobile_app`. `_cart_lookup` refuses a cart from another app (`mf_lms_cart_call_handler.py:776-779`). The app record must be `app_type='lms'`, or the generic `cart_*` endpoints that trust client prices stay live (`LMS/mf_lms_cart/models/generic_cart_lms_guard.py`).
- **Partner gateway.** `POST /lms/api/developer` exists (per-partner hashed secret; create/suspend/remove subscription; **billed to the partner**; cannot create accounts). ECMS Pro already uses it (`LMS/mf_lms_api_developer/controllers/developer_api.py:78-80`; `models/developer_api_subscriptions.py:133-171`). **It is not suitable for B2C sales.**

### B.6 OAuth provider
`mf_lms_auth` is an OAuth2 provider for **res.users** (staff), authenticated through `/web/login`. It issues opaque tokens and adds `roleid=1` to userinfo for every internal user (`LMS/mf_lms_auth/controllers/oauth.py:59-67, 239-245, 278-281`). It suits **staff** single sign-on, not students.

### B.7 Pre-existing security issues (they affect the app today)

| # | Issue | Evidence |
|---|---|---|
| S1 | Re-saving `account_signup` changes the phone but keeps `otp_verified`. `_validate_step_sequence` exists but is **never called**, so an account can be completed for a phone that was never verified. | `mf_registration_session.py:342-346, 459-495, 976-979` |
| S2 | Saving `account_signup` with a phone that already has an active session returns **that other session's `registration_token`** (session hijack). | `REG:1421-1512`; `mf_registration_session.py:421-432` |
| S3 | `account_phones` (unmasked phones) and `account_add_phone_*` authenticate by `moodle_user_id` alone (IDOR). | `REG:3836-3910, 3916-4027, 4033-4179` |
| S4 | The add-phone token carries an unsalted SHA-256 of the 6-digit OTP and the attempt counter, signed but not encrypted. The code can be brute-forced offline and the attempt counter reset by replaying the token. Combined with S3 this gives **account takeover**. | `REG:3984-3986, 4005-4019, 4064-4089`; `mf_registration_session.py:264-267` |
| S5 | Every HMAC key (forgot-password, add-phone, device-change, login-selection) = `sha256(database.uuid + namespace)`, and `database.uuid` is returned to any logged-in Odoo user. | `REG:902-910, 3042-3048, 3757-3763`; `DEV:664-668`; `odoo/addons/web/controllers/session.py:73-82` |
| S6 | No attempt throttle anywhere: login, password change and coupon codes can be guessed (the code says so itself). Login also leaks whether an account exists (404 "No account found" vs 401 "Wrong password"). | `REG:4266-4269`; `REG:~533-560, ~603-616` |
| S7 | The student's app password (`mf.lms.account.user.password`) and the Moodle password (`moodle_user_password`) are plaintext `Char` fields with no `groups=` restriction. Every `group_lms_user` has read access to both models. Registration OTPs are stored hashed (unsalted SHA-256). | `LMS/mf_lms_core/models/mf_lms_account_user.py:29`; `LMS/mf_lms_core/models/mf_lms_account.py:530`; `LMS/mf_lms_core/security/ir.model.access.csv:32,34`; `REG:1577` |
| S8 | Device tokens are minted with only the app keys, and the `windows` class comes from a client-supplied platform, so the device gate can be bypassed. | `MOB/mf_mobile_app_base/models/device_call_handler.py:38-60` |

---

## C. Moodle

### C.1 Web services the website would use
- **The mobile service.** `moodle_mobile_app` is `MOODLE_OFFICIAL_MOBILE_SERVICE` (`MDL/lib/moodlelib.php:562`). It includes the student quiz functions:
  - `start_attempt`, `get_attempt_data`, `save_attempt`, `process_attempt`, `get_attempt_review`;
  - the access-information functions, `get_quiz_required_qtypes`.

  Source: `MDL/mod/quiz/db/services.php:31-202`.
- **What it leaves out:** `core_user_create_users`, `enrol_manual_enrol_users` and file upload (`MDL/lib/db/services.php`).
- **`login/token.php`:**
  - It issues a token to **any** HTTP client: it sends CORS `*` and has no user-agent check.
  - It does **not** run the `auth_mfphone` phone-to-username rewrite (`MDL/login/token.php:26-58`).
- **One shared token.** `generate_token_for_current_user` reuses the latest valid permanent token for the same user and service. **The app and a website on `moodle_mobile_app` therefore share one token** (`MDL/lib/external/classes/util.php:336-424`).
- **Token lifetime.** Locally `tokenduration` = 7257600 s (84 days). `passwordchangetokendeletion=0` locally, so a password change does not delete tokens (`MDL/admin/settings/security.php:128-134`).
- **Autologin keys are app-only.** `tool_mobile_get_autologin_key` works only for the MoodleMobile user agent, lives 60 s and is bound to the caller's IP, so a website backend cannot use it to sign browsers into Moodle (`MDL/admin/tool/mobile/classes/external.php:313-331`; `classes/api.php:53, 437-469`).
- **Native Moodle pages** need a MoodleSession cookie plus sesskey. Locally `allowframembedding=0`, so Moodle pages cannot be framed (`MDL/lib/weblib.php:1620-1623`).

### C.2 Quiz rules the server enforces
- **Every validated call checks** ownership, `mod/quiz:attempt`, time expiry, access rules and preflight (`MDL/mod/quiz/classes/external.php:1083-1153`).
- **`process_attempt` skips access rules *and* `handle_if_time_expired`** (`external.php:1618-1621`). Expiry state changes happen in `get_attempt_data`, `save_attempt`, `get_attempt_summary`, the access-information call and the cron.
- **The client's time-up flag is never trusted when an end time exists:**
  - The server forces it true after `timeclose-2s` and false before that.
  - A submit after `timeclose + graceperiodmin` is "too late" and **its answers are dropped**.
  - Under grace-period handling the attempt is abandoned later.

  Sources: `MDL/mod/quiz/classes/quiz_attempt.php:2148-2250`; `locallib.php:65`. Local `graceperiodmin` = 60 s, overdue default `autosubmit`.
- **End time** is the minimum over the rules: time limit, or close date. The web-service API returns an absolute `endtime`, not time left (`MDL/mod/quiz/classes/access_manager.php:461-470`; `external.php:2236-2238`).
- **Sequence checks:**
  - A stale `sequencecheck` on a submit throws `question_out_of_sequence_exception`; a stale autosave is skipped silently.
  - **A slot without `:sequencecheck` is dropped silently.** A web player must send back the hidden input exactly.

  Sources: `MDL/question/engine/questionusage.php:637-670, 792-822`.
- **Web-service calls have no session,** so a quiz password must be sent on **every** call, and Safe Exam Browser cannot work over web services (`MDL/lib/setup.php:868-870`; `MDL/mod/quiz/accessrule/password/rule.php:42-45`; `accessrule/seb/rule.php:299-322`).
- **Server time.** `local_mediafish_odoo_get_server_time` is in the mobile service "for timed-quiz sync" (`CM/local/mediafish_odoo/db/services.php:145-150`).
- **Theme.** It does not override quiz renderers; quiz pages are restyled with SCSS only (`CM/theme/mediafish_theme/scss/_overrides.scss:143-160`).

### C.3 Custom plugins relevant to the website

| Plugin | Finding | Evidence |
|---|---|---|
| **mod_video** (exposure check) | **Still valid.** `get_videos_by_courses` is in the mobile service and returns `embedurl`, `videourl` and `videoid`. The only gate is course-level `require_login`, which admits guests, plus `uservisible`. `mod/video:view` is granted to guest and user. Embed URLs are **permanent PeerTube URLs with no token, signature or expiry**. | `CM/mod/video/db/services.php:37-44`; `classes/external.php:113-173`; `db/access.php:28-35`; `classes/local/video_url_normalizer.php:194-232` |
| PeerTube tokens | **Student token-gating does not exist.** The only token minting is in `mf_lms_store`, for internal Store-desktop users, on one shared PeerTube account. | `LMS/mf_lms_store/models/peertube_service.py:59-84`; `controllers/store.py:31-86` |
| qtype_mfaiessay | Custom, AI-graded, manual-graded. It has no `db/mobile.php`, so the app cannot render it. | `CM/question/type/mfaiessay/` |
| mod_bubblesheetquiz | `upload_scan` accepts any `attemptid` and regrades it (**IDOR, grade tampering**). Start/save/process are exposed in the mobile service with no paper-only guard. | `CM/mod/bubblesheetquiz/classes/external/upload_scan.php:57-97`; `db/services.php:87-131, 318-348` |
| auth_mfphone | Turns a phone number into a username only on `/login/index.php` and never issues tokens. Its account-selection page lists real usernames to unauthenticated visitors, with no captcha or throttle. | `CM/auth/mfphone/auth.php:67-134`; `select.php:105, 368-369` |
| local_odoo | Grants system **Manager** to every Odoo internal user that logs in via OAuth (`roleid=1`) and never removes it. `sso.php` has an open redirect. | `CM/local/odoo/classes/observer.php:41-107` |
| local_mediafish_odoo | Odoo's integration service `local_mediafish_odoo_export`. All its local functions are also in the mobile service. | `CM/local/mediafish_odoo/db/services.php:19-196` |
| Local dev DB (not production) | 2 quizzes, 154 questions (multichoice 146, mfaiessay 4, combined 3). A hand-made `odoo` service with 400+ functions and a non-expiring token. | read-only `psql` aggregates |

---

## D. ECMS Pro: what can be reused

| Asset | Where | Reuse verdict |
|---|---|---|
| Server-rendered public site ("site-kit"): a plain `node:http` process rendering pages, SEO, JSON-LD, sitemap | `ECMS/apps/api/src/site`, `src/site-kit`, `apps/api/tsconfig.site.json`, `docs/SITE.md` | **Reuse** for the public catalog and landing pages (SEO without Angular SSR) |
| Cookie and CSRF helpers (`__Host-` cookie, `assertSameOriginApiCall`, `assertSameSite`) | `apps/api/src/auth/cookies.ts:8-48`; `apps/api/src/commerce/common/request.ts` | **Reuse** |
| Refresh-token rotation with reuse detection; 15-min JWT access token | `apps/api/src/auth/token.service.ts`, `refresh-tokens.ts` | **Do not reuse as is.** The exam site uses an opaque server-side session (03, decision 2), which is simpler. |
| Throttler (global 300/60 s; login 10/min) | `apps/api/src/auth/auth.module.ts:26`; `auth.controller.ts:13-19` | Reuse. In-memory and single-process: **fine for one BFF process** (documented limit). |
| OTP policy (6 digits, 5 min TTL, 5 attempts, 60 s gap, 3 per 15 min and 6 per day per phone, 20 per hour per IP hash) | `apps/api/src/commerce/otp/otp-policy.ts`, `otp.service.ts` | **Reuse the limits** as BFF rate limits in front of Odoo's OTP. The code itself is not reused, because registration OTP must stay in Odoo for parity. |
| Odoo JSON-RPC client pattern (`LmsClient`, `OdooClient`; in-doubt handling of write errors) | `apps/api/src/modules/lms/lms-client.ts`; `apps/api/src/commerce/odoo/odoo-client.ts:388-392` | **Reuse the pattern** for the `/api/call` client |
| HMAC webhook ("doorbell") + outbox; compare-and-set state update | `apps/api/src/commerce/billing/callback.ts`, `doorbell.ts`, `apply.ts` | Reuse for the tracking outbox (CAPI) and any future Odoo→BFF callback |
| Phone helpers | `packages/shared/src/eg/phone.ts` (Egypt-only regex) | **Not enough.** The app accepts international numbers. Use `libphonenumber-js`, which is already an ECMS dependency but never imported. |
| Angular shell: Taiga providers, "Signal" design tokens (charcoal #444444, red #dc0022, Rubik), dark mode, Transloco, AuthService and interceptor, form-guard | `apps/web/src/styles/_tokens.scss:6-54`; `_taiga.scss`; `apps/web/src/app/core/**` | **Reuse** (FR-7) |
| Arabic style and privacy docs | `docs/ARABIC-STYLE.md`, `docs/PRIVACY.md` | Reuse as the starting point |
| Ops: Caddy, systemd units, `deploy.sh` (release + rollback), `ecms-backup.sh`, `site-check.mjs` | `deploy/`, `scripts/deploy.sh`, `docs/OPS.md` | **Reuse** |

**What ECMS Pro does not have:**
- any Moodle client or Moodle reference;
- a student-facing login, whether portal or phone-OTP;
- an online quiz feature (its "exams" are paper-score entry);
- CI for the API or web.

---

## E. What this means for the website (summary)

1. **No secret can be kept in the browser.** The website needs a server (a BFF) that holds the app keypair, performs the credential exchange (Odoo returns plaintext Moodle passwords) and holds the Moodle token.
2. **The BFF must derive the student's identity itself.** Odoo trusts whatever `moodle_user_id` it receives, so the BFF must take that id from the Moodle token (`core_webservice_get_site_info`), never from the browser.
3. **Same `mf.mobile_app` record.** Logins, carts, services, prices and idempotency are all per app, so the web must use the same record to behave like the app (FR-2, FR-4).
4. **A web login evicts the phone** if device binding is on, because a browser takes the phone's slot.
5. **Public price pages need a new endpoint,** because pricing requires a known student.
6. **A web quiz player is feasible over the mobile service.** The server enforces timing and grading. The player must echo sequence checks, resend the quiz password on every call, and keep server time.
7. **Videos are not protected,** so putting them on a public marketing site widens an existing leak.
8. **The critical security issues** (§B.7) are reachable today with the public app keys. A marketing launch raises traffic and attention.
