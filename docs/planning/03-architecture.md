# 03 — Architecture

> Target architecture for exam.tadreb.live, the nine decisions behind it (each with options and a recommendation), and the diagrams. Facts about existing systems are cited in [01](01-discovery-report.md); this document cites only what a decision depends on.

## 1. Shape in one paragraph

exam.tadreb.live is one domain with three parts, plus an admin site:
- **public pages**, server-rendered by the ECMS site-kit, for SEO and speed. Visitors land on this professional website, never straight on a login page. Its pages are **edited in the admin site** (D10);
- **a student portal**, an Angular SPA in the ECMS UI under `/learn/`, for register, login, cart, payment and exams. It is reached from the site's "Log in" and "Register" buttons;
- **a BFF** (NestJS), which is the only thing that talks to Odoo and Moodle;
- **admin.exam.tadreb.live**, where staff choose which courses the website offers (D4) and edit the site's pages (D10). It has its own admin accounts (D6).

> **Changed 2026-12-03 by the owner:**
> - The public website comes first.
> - The admin site is in the MVP.
> - The course choice lives in the exam database.
> - The site's content is editable.
> - Visitors see public prices.
>
> This changes D4 and D6 and adds D10. The flows themselves stay those of the mobile app (02).

**The BFF acts as one more copy of the mobile app, running on a server:**
- It uses the **same `mf.mobile_app` record** and the same `/api/call` endpoints for identity and commerce.
- It uses the same `moodle_mobile_app` web-service token for exams.
- It keeps every secret (app keypair, Moodle token, device token) in a server-side session, and **takes the student's identity from Moodle, never from the browser**.

**New code in other systems:**
- one small Odoo module (`mf_lms_exam_web`) for public prices (`get_web_catalog`), an allowlisted payment return URL and attribution fields;
- a security-fix track (M0) for pre-existing issues.

**Moodle needs no new plugin for the MVP.**

## 2. System context

```mermaid
flowchart LR
  student(["Student - browser"])
  appuser(["Student - mobile app (unchanged)"])
  staff(["Staff - Odoo backend"])

  subgraph exam["exam.tadreb.live (new)"]
    web["Public pages + student portal"]
    bff["BFF"]
  end

  odoo["Odoo 19 - api.tadreb.live /api/call"]
  moodle["Moodle 5.2 - www.tadreb.live web services"]
  pay["Fawry / OPay hosted pages"]
  mkt["GA4 / Meta / TikTok"]
  captcha["Cloudflare Turnstile"]

  student --> web
  web --> bff
  bff --> odoo
  bff --> moodle
  bff --> mkt
  student --> pay
  pay -- webhook --> odoo
  student -. pixels after consent .-> mkt
  web --> captcha
  appuser --> odoo
  appuser --> moodle
  staff --> odoo
  odoo -- enrol, create users --> moodle
```

## 3. Components

```mermaid
flowchart TB
  subgraph browser["Browser"]
    pages["Public pages - HTML from site-kit"]
    spa["Portal SPA - Angular 22, Taiga UI, Transloco"]
  end

  subgraph appvps["App VPS"]
    caddy["Caddy - TLS, routing, security headers"]
    site["exam-site - site-kit node process"]
    subgraph api["exam-api - NestJS BFF"]
      sess["session + CSRF + rate limits"]
      ident["identity: register, login, forgot password, phones"]
      cat["catalog + prices"]
      com["cart + payments + polling"]
      quiz["exam player API"]
      track["tracking outbox: CAPI, Events API"]
      oc["OdooClient - /api/call"]
      mc["MoodleClient - REST + token.php"]
    end
  end

  subgraph dbvps["DB VPS - private network"]
    pg[("PostgreSQL 18 - exam DB")]
  end

  cdn["DO Spaces + CDN - static assets, backups"]
  odoo["Odoo + mf_lms_exam_web"]
  moodle["Moodle"]

  pages --> caddy
  spa --> caddy
  caddy --> site
  caddy --> api
  spa -. bundle .-> cdn
  site --> oc
  ident --> oc
  ident --> mc
  cat --> oc
  com --> oc
  quiz --> mc
  sess --> pg
  track --> pg
  oc --> odoo
  mc --> moodle
```

**Routes on the one domain**

| Path | Served by |
|---|---|
| `/` and every CMS page, `/courses/<slug>`, `/categories[/<id>]`, `/en/…`, `/sitemap.xml`, `/robots.txt` | site server (site-kit, D10) |
| `/learn/*` | SPA (shell from Caddy, assets from the CDN) |
| `/files/*` | Caddy, from the media directory (immutable) |
| `/api/*` | BFF (student routes only) |

**Routes on admin.exam.tadreb.live** (D6)

| Path | Served by |
|---|---|
| `/` and every admin screen | admin SPA (`apps/admin`) |
| `/api/admin/*` | BFF (admin routes; refused on the public host) |
| `/__preview/*` | BFF (draft rendering for the editor, D10) |
| `/files/*` | Caddy, from the media directory |

**What the BFF database holds**
- `session`: hashed id, `moodle_user_id`, encrypted Moodle token, encrypted device token, quiz preflight data, created and last-seen times, IP hash.
- `idempotency_key`: (session, cart, method) → key.
- `tracking_outbox`: event id, payload, state, attempts.
- `audit`: login, payment init, attempt submit.
- `attribution`: first-touch UTM and click ids per browser, until registration.
- `web_course`: the chosen courses and their web texts (D4).
- `admin_user`, `admin_audit`: admin accounts (password hash, encrypted TOTP secret) and their actions (D6).
- `cms_pages`, `cms_page_versions`, `cms_globals`, `cms_media`, `site_state`: the website's content (D10).

**Not in the BFF database:** prices, course names of record, carts, student accounts. They stay in Odoo; there is no second copy.

## 4. The decisions (D1–D9 approved 2026-12-03; D10 added the same day)

### D1 — Identity (FR-2)

| Option | For | Against |
|---|---|---|
| **A. Reuse the same `mf.mobile_app` record** (the web is one more client of the app) | Same logins and passwords, same carts, prices, services, idempotency ledger and OTP providers. No duplicate accounts by construction. No Odoo data change. | The web inherits the app's device-binding rules (handled in D2/I14). Odoo cannot tell web traffic from app traffic, except by `device_token` platform and request metadata. |
| B. New `mf.mobile_app` record for the web | Separate stats and config | Odoo would reuse the *account* by phone (`REG:2247-2330`) but create **separate login rows and passwords**. Carts are refused across apps (`mf_lms_cart_call_handler.py:776-779`). Payment and services config would be duplicated. **Breaks "exactly like the app".** |
| C. New identity (Odoo portal users or Moodle direct login) | Standard | Students have no `res.users` and do not know their Moodle password (01 §B.2). Duplicates everything. |

**Recommendation: A.** The BFF holds the app's keypair server-side. The keypair is already public in the app bundle, so this exposes nothing new.

### D2 — Web authentication and sessions

| Option | For | Against |
|---|---|---|
| **A. Opaque server-side session** in a `__Host-exam_sid` cookie (HttpOnly, Secure, SameSite=Lax). The BFF does Odoo `resolve_moodle_credentials` → Moodle `token.php`, then reads `moodle_user_id` from `core_webservice_get_site_info`. | No secret in the browser. Identity cannot be faked (closes the Odoo `moodle_user_id` IDOR for the web channel). One mechanism; easy logout. | Needs a DB-backed session store (Postgres on the DB VPS) |
| B. ECMS-style 15-min JWT in memory + rotating refresh cookie | Existing code | More moving parts. Built for multi-tenant/desktop, which the exam site does not need. Still needs a server-side token store. |
| C. Browser holds the Moodle token and calls Moodle directly (Moodle sends CORS `*`) | Least server code | Token exposed to XSS. Odoo calls would still need the app keys in the browser. Rejected. |

**Recommendation: A.** Details:
- **Lifetime.** 30-day sliding session, plus a 12 h idle timeout.
- **CSRF.** SameSite=Lax, plus the required header `X-Exam: 1` and an Origin check on every state-changing call (reuse ECMS `assertSameOriginApiCall`).
- **No password kept.** The Moodle password is used once and discarded. On `invalidtoken` the BFF ends the web session and asks the student to log in again. The app behaves the same way when its token dies.
- **Logout destroys only the web session. It never deletes the Moodle token,** because the app shares it (`MDL/lib/external/classes/util.php:403-405`).
- **Device binding.** If V1 shows `device_binding_enabled` on, add a `web` device class in `mf_lms_exam_web`. A web login then never evicts the phone. The first web bind needs an OTP and does **not** rotate the Moodle password.

### D3 — Exam delivery (FR-5)

| Option | For | Against |
|---|---|---|
| **A. Native web player over the mobile web service, through the BFF** (`mod_quiz_start_attempt`, `get_attempt_data`, `save_attempt`, `process_attempt`, `get_attempt_review`) | Same attempts on web and app by construction. Moodle stays authoritative on timing and grading (`MDL/mod/quiz/classes/quiz_attempt.php:2148-2250`). ECMS UI. **No Moodle change.** Covers every qtype in use today, including mfaiessay, which the app cannot show. | We build the player: render Moodle question HTML safely, echo sequence checks, server-time timer, autosave. Drag-and-drop qtypes are not in MVP. |
| B. Send students into Moodle's own quiz pages (SSO) | Every qtype works | Students do not know their Moodle password, and `tool_mobile` autologin is app-only (`MDL/admin/tool/mobile/classes/api.php:53, 437-469`). It needs a **new Moodle plugin** to mint one-time login keys. The UI is the Moodle theme, not ECMS. Frames are blocked (`allowframembedding=0`). |
| C. Host the app's browser build | Exact parity | Puts the app keys and tokens in `localStorage` (`SecureStorageMock`). No SEO. Not the ECMS UI (FR-7, FR-8). Customising it means changing the app. **Rejected.** |

**Recommendation: A.** Quizzes with unsupported qtypes, or flagged "app only", show a "take this exam in the app" card. B becomes a Phase 3 fallback only if a real quiz needs it.

**Player rules taken from Moodle's behaviour (01 §C.2):**
- Echo `:sequencecheck` exactly.
- Resend preflight data (the quiz password, held in the session) on every call.
- Compute the timer as server `endtime` − server now.
- Before a deadline submit, call `get_attempt_data` once so `handle_if_time_expired` runs; `process_attempt` skips it.
- On out-of-sequence, re-fetch and retry once, as the app does.

### D4 — Catalog curation (FR-3)

| Option | For | Against |
|---|---|---|
| **A. Odoo module `mf_lms_exam_web`** adds web fields to the models Odoo already mirrors: `mf.moodle.category` (`LMS/mf_lms_core/models/moodle_category.py:25`), `mf.moodle.course` (`moodle_course.py:24`), and `mf.moodle.course.content` with `moodle_cmid` (`moodle_course_content.py:16`). | One source of truth: courses and prices already live there. Staff already use the Odoo backend. Access control exists. | Odoo form UX for marketing text is basic |
| B. A BFF table plus a new admin.exam.tadreb.live UI | Best editing UX | A second catalog to keep in sync with Odoo/Moodle. Needs a whole admin app and staff auth. |
| C. Moodle course custom fields or tags | Lives next to the content | The BFF would read the Moodle catalog with a privileged token. Prices still live in Odoo. Two places. |

~~Recommendation: A.~~ **Decided 2026-12-03 by the owner: B.** The choice is kept in the exam database and edited at admin.exam.tadreb.live (D6).

**What the exam database holds per chosen course** (`web_course`, keyed by the Moodle course id):
- published, sequence, slug;
- title and summary `{ar, en}` (empty = the Odoo name);
- image (D10 media library);
- SEO title and description;
- per-quiz `app_only` flags (D7).

**What it never holds:** names of record, prices, groups, enrolments. These are read live from Odoo and Moodle with the app's own calls (02).

**One new Odoo call** (in `mf_lms_exam_web`): `get_web_catalog`.
- It is read-only and returns the app's Moodle instance's courses that have online subscriptions on: Moodle id, name, category, category id, Moodle sortorder, and every online subscription price line.
- Its price lines have the same shape as `_cs_serialize_price(with_group=True)`, without the per-student group filter of `_cs_available_prices_for` (`CS:477-497`).
- It also returns a top-level `categories` list: the visible Moodle categories on the way up to the returned courses (id, path, sortorder, name, description), the instance root left out (S6).
- It feeds three things: the admin's course picker, the public prices (visitors see "from" the lowest line) and the public category pages (`/categories[/<id>]`).
- The BFF caches it for 60 s and serves it stale for up to 24 h (05).
- It is needed because pricing needs a known student today (`CS:369-383`), and no existing call returns prices without one. The developer API's `get_catalog` has courses but no prices: `mf_lms_api_developer/models/developer_api_service.py:286`.
- Logged-in students still get their personal prices from the existing `get_courses_subscription_info`.

**Enforcement:** the BFF refuses every course and quiz that is not chosen and published, on every route. This covers the catalog, course pages, cart lines, My courses and the exam player. A student enrolled in other courses through the app sees only the chosen ones on the web.

**Until `get_web_catalog` ships:** the site shows the chosen courses with "prices after login", and the admin types the Moodle course id by hand.

### D5 — Web payments (FR-4)

| Option | For | Against |
|---|---|---|
| **A. Same rails via `init_cart_payment`, hosted only, plus one Odoo change: honour a `return_url` from an allowlist** (`https://exam.tadreb.live/learn/pay/return`) | Same settlement, receipts, enrolment and retries as the app. No card data on the web (no PCI scope). The student comes back to the site. | One small Odoo change in `mf_lms_exam_web`: the URL is read today but never passed on (`PAY:257`) |
| B. Same rails, no Odoo change: open the provider in a new tab and poll in the original tab | Zero Odoo change | The provider tab ends on an Odoo page. Popup blockers. Worse conversion. **Fallback if A is refused.** |
| C. Integrate Fawry/OPay directly in the BFF | Full control | Duplicates Odoo's settlement, receipts and enrolment. Breaks "exactly like the app". Rejected. |

**Recommendation: A.**

**MVP rails:**
- Fawry hosted card;
- refcode (Fawry/OPay);
- LMS wallet;
- activation codes.

**Never on the web:** Fawry `server_side` (card data via Odoo).

**Rules:**
- The BFF creates the idempotency key per (session, cart, method), so a double click cannot pay twice.
- Polling uses the app's cadence: 5 s, 30 min (01 §A.5).
- Analytics `Purchase` fires only on `paid`.

### D6 — Admin portal (admin.exam.tadreb.live)

| Option | For | Against |
|---|---|---|
| **A. No separate admin in the MVP.** Use Odoo backend menus "Exam Web" from `mf_lms_exam_web`: curation, SEO texts, tracking IDs, banners. | Zero new app. Staff, groups and audit trail exist. Prices, courses and students are already there. | Odoo editing UX for landing pages is plain |
| B. admin.exam.tadreb.live in the ECMS stack, with staff SSO through `mf_lms_auth` OAuth2 (`LMS/mf_lms_auth/controllers/oauth.py`), writing through Odoo | Marketing-friendly UI | A second app to secure and deploy. Every write still goes to Odoo. |
| C. Use the Moodle admin | — | Wrong system for prices, students and marketing |

~~Recommendation: A~~ (pushback on the brief). **Decided 2026-12-03 by the owner: an admin site in the MVP**, a variant of B with its own admin accounts instead of Odoo SSO.

**Accounts**
- Admins log in with email, password and a 6-digit authenticator-app code (TOTP).
- Accounts are created on the server with `npm run admin -- create <email>`. There is no self-service sign-up and no password reset by email; an operator resets them with the same command.
- The code is copied from ECMS Pro: `apps/api/src/auth/password.ts`, `totp.ts`, `totp.service.ts`, `cli/platform-admin.ts`.

**Sessions:** a separate host-only cookie on admin.exam.tadreb.live (never sent to exam.tadreb.live). It has a shorter lifetime than a student session. Same-origin and CSRF checks run against the admin origin.

**Limits and audit:** per-IP and per-email login limits (05 §3). An `admin_audit` row is written for every login, publish, course change and account change.

**What admins can edit:**
- the chosen courses (D4);
- the site's pages, header, footer and images (D10).

Prices, students, payments and enrolments stay in Odoo and are not editable here. Staff use the Odoo backend for those, as today.

**App:** `apps/admin` is an Angular + Taiga app. It shares `apps/web`'s core (i18n, Taiga setup, API interceptor) and hosts the ECMS page editor (D10). It is served at the root of admin.exam.tadreb.live with `robots: noindex`.

### D7 — Content protection

| Option | For | Against |
|---|---|---|
| **A. Deterrence + server rules + per-quiz "app only" flag** | Honest about what a browser can do. Cheap. | Screenshots remain possible |
| B. Make every exam app-only | Strongest protection | Defeats the purpose of the website |
| C. Third-party proctoring (webcam, screen) | Strong | Cost, privacy (PDPL), student friction. Phase 3 at most. |

**Recommendation: A.**

**Deterrence:**
- a visible watermark on exam pages (student name, masked phone, time);
- copy, context-menu and print disabled (deterrent only).

**Server rules, all native Moodle:**
- shuffle questions and answers;
- random questions;
- tight time limits;
- review options that hide answers until close.

**"App only" flag** for high-stakes quizzes.

**No videos on the web in the MVP.** Today's embed URLs are permanent and untokenised (01 §C.3), so the web must not spread them further.

### D8 — Code placement

| Option | For | Against |
|---|---|---|
| **A. This repo (`tadrebliveEXAM`), npm workspaces mirroring the ECMS layout** (`apps/api`, `apps/web`, `apps/site`, `packages/shared`). Copy the ECMS modules listed in 01 §D, with a provenance header. | Independent releases. ECMS is a multi-tenant SaaS with a different domain. The copied set is small and stable. | Fixes must be ported by hand between the two repos |
| B. New apps inside the ECMS Pro monorepo | Direct reuse | Couples the exam site to ECMS releases, tenancy middleware and CI. Larger blast radius. |
| C. Extract a shared package and publish it | Clean long-term | Up-front refactor of ECMS before any exam work |

**Recommendation: A.** Move to C only if both codebases keep changing the same modules.

**Other placements:**
- **Odoo:** `mf_lms_exam_web` in the `mediafish_lms` repo. The M0 fixes go into the existing modules.
- **Moodle:** nothing for the MVP.

### D9 — Infrastructure

| Option | For | Against |
|---|---|---|
| **A. App VPS (Caddy + exam-site + exam-api + static shell) + DB VPS (PostgreSQL 18, private network) + DO Spaces/CDN** | These roles already exist (00 §5). Same ops as ECMS (`deploy.sh`, systemd, backups). | Single BFF process = single point of failure (accepted for the MVP; restart in seconds) |
| B. Co-host on the Moodle or ECMS server | No new server | Exam peaks would compete with Moodle itself, and different release cycles |
| C. Managed platform (DO App Platform + Managed PostgreSQL) | Less ops | Cost; the team already runs the ECMS pattern |

**Recommendation: A.**

**Runtime choices:**
- One BFF process. In-memory throttling is acceptable at that size (comment: *shortcut: in-memory limits, move to Postgres or Redis when running more than one process*).
- Secrets in `/etc/exam/api.env` (0600) plus `LoadCredential=`, as in ECMS.
- Nightly `pg_dump` to Spaces.

**DNS:** `exam.tadreb.live` and `admin.exam.tadreb.live` A records point to the app VPS. The Moodle nginx wildcard redirect (`Custommodules/tadreb.live.conf:52-63`) matters only if a wildcard DNS record points to the Moodle host (00 V6).

### D10 — Website content (added 2026-12-03 by the owner)

| Option | For | Against |
|---|---|---|
| A. Pages fixed in code; only the course list is edited in the admin site | Fastest to launch | Every text change needs a developer and a release |
| **B. ECMS Pro's page system (CMS), copied for one site** | Staff edit pages, header, footer and images without a release. The block catalog, renderer, editor with live preview, autosave, publish and version history already exist and are tested in ECMS. | About 21,000 lines to copy (mostly as-is); about a dozen API files need rewiring away from ECMS tenancy |

**Decided: B** (the owner's choice).

**What is copied** (provenance header on each file, as in M1):
- **Shared:** the block catalog and schemas (`packages/shared/src/site/blocks.ts`, `cms.ts`, richtext, seo).
- **API:**
  - pages and globals services with draft → publish → version history;
  - the publish check;
  - preview tokens;
  - the media library (images prepared in the browser, checked and stored on the server's disk by content hash, served by Caddy at `/files/*`);
  - the site server (`node:http`, in-memory snapshot of published content, LRU HTML cache, purge on publish).
- **Web:** the page editor (`apps/web/src/app/shared/site-editor/`, which talks to its backend only through `SITE_EDITOR_API`) and the pages, navigation, globals, media and SEO-defaults screens.

**What is rewired:**
- ECMS's tenant context and transactions become this BFF's Drizzle `db.transaction()`.
- `@Can('cms:*')` becomes the admin guard.
- The platform-vs-centre host logic, `/signin`, plans and `platform_settings` are removed.
- The `pricing` block becomes a **`courses` block** (which chosen courses, in which order) fed from D4.
- The course page (`/courses/<slug>`) is a page type with JSON-LD `Course` + `Offer`.

**What is left behind** (back later only if asked):
- blog, help centre, redirects;
- the lead form, analytics/RUM intake, scheduled publishing;
- ECMS's mock screens and marketing copy.

**Page kinds kept:** home, about, contact, landing, standard, course, 404 and 500. The first content is written in Arabic and English for the owner to review, then edited in the admin site.

**Limits:** 40 sections and 256 KB per page; images PNG/JPEG/WebP, 2 MB each.

**Preview:** the editor's preview iframe loads `/__preview/<token>` from the **admin host** (same origin). Preview tokens and the purge share one HMAC secret (`EXAM_SECRET_KEY`).

## 5. Deployment

```mermaid
flowchart LR
  user(["Browser"])
  dns["DNS - exam.tadreb.live"]
  cdn["DO Spaces CDN - SPA assets, images"]

  subgraph vpsA["App VPS (Ubuntu, systemd)"]
    caddy["Caddy :443"]
    sitep["exam-site.service :3101"]
    apip["exam-api.service :3100"]
    rel["/srv/exam/releases/* + current symlink"]
  end

  subgraph vpsB["DB VPS"]
    pg[("PostgreSQL 18 :5432 - private IP only")]
    bk["nightly pg_dump"]
  end

  odoo["Odoo host - api.tadreb.live"]
  moodle["Moodle host - www.tadreb.live"]
  spaces["DO Spaces - backups bucket prefix"]

  user --> dns --> caddy
  user --> cdn
  caddy --> sitep
  caddy --> apip
  apip -- private network, TLS --> pg
  sitep --> apip
  apip -- HTTPS --> odoo
  apip -- HTTPS --> moodle
  bk --> spaces
```

**Environments**
- **local:** Docker PostgreSQL. Point at a **staging** Odoo DB and Moodle copy (00 V9).
- **staging:** same layout on a separate host or ports. It talks to staging Odoo, which holds its own copy of the same `mf.mobile_app` record.
- **production.**

**Release flow:**
1. Build in CI.
2. Upload the artefact.
3. `deploy.sh` switches the release symlink.
4. Health check.
5. Automatic rollback on failure (ECMS `scripts/deploy.sh` pattern).

## 6. Sequences

### 6.1 Registration (FR-1)

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant T as Turnstile
  participant X as BFF
  participant O as Odoo /api/call
  participant M as Moodle

  B->>X: GET /api/register/start
  X->>O: registration_start
  O-->>X: registration_token
  X-->>B: ok (token kept in server session)
  B->>T: solve challenge
  B->>X: POST account_signup {phone E.164, country, turnstile}
  X->>X: verify turnstile, rate-limit phone and IP
  X->>O: registration_save_step account_signup
  X->>O: registration_send_otp
  O-->>B: SMS or WhatsApp code (via provider)
  B->>X: POST otp {code}
  X->>O: registration_verify_otp
  loop steps 3 to 9 (password, info, address, education, parent, image, more contact)
    B->>X: POST step data
    X->>O: registration_save_step
  end
  B->>X: POST complete
  X->>O: registration_complete {registration_token, password, attribution - new optional field}
  O->>M: core_user_create_users (sync)
  O-->>X: moodle_username, moodle_password
  X->>M: login/token.php service moodle_mobile_app
  M-->>X: token
  X->>M: core_webservice_get_site_info
  M-->>X: userid
  X->>X: create session, discard Moodle password
  X-->>B: Set-Cookie __Host-exam_sid, redirect to /learn
  X->>X: queue CompleteRegistration in tracking outbox
```

### 6.2 Login (with multi-account)

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant X as BFF
  participant O as Odoo /api/call
  participant M as Moodle

  B->>X: POST /api/login {identifier, password}
  X->>X: rate-limit identifier and IP
  X->>O: resolve_moodle_credentials
  alt one account
    O-->>X: moodle_username, moodle_password
  else several accounts on the phone
    O-->>X: multi_account_required, selection_token, accounts
    X-->>B: list of accounts (token kept server-side)
    B->>X: POST /api/login/select {account}
    X->>O: finalize_moodle_credentials
    O-->>X: moodle_username, moodle_password
  else wrong identifier or password
    O-->>X: 404 or 401
    X-->>B: one generic error (no enumeration)
  end
  X->>M: login/token.php service moodle_mobile_app
  M-->>X: token (same token the app holds, if any)
  X->>M: core_webservice_get_site_info
  M-->>X: userid, fullname
  X->>X: new session (rotate id), store encrypted token
  X-->>B: Set-Cookie __Host-exam_sid
```

### 6.3 Purchase → enrolment

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant X as BFF
  participant O as Odoo
  participant P as Fawry hosted page
  participant M as Moodle

  B->>X: POST /api/cart/lines {course, group, months}
  X->>O: add_cart_line {moodle_user_id from session}
  B->>X: POST /api/checkout
  X->>O: checkout_cart, select_payment_method
  B->>X: POST /api/pay {method}
  X->>X: idempotency key per session, cart and method
  X->>O: init_cart_payment {idempotency_key, return_url allowlisted, metadata}
  O-->>X: redirect_url
  X-->>B: redirect_url
  B->>P: pay
  P->>O: webhook (signed)
  O->>O: settle - receipt, payment
  O->>M: enrol_manual_enrol_users roleid 5, timeend
  O->>M: core_group_add_group_members
  P-->>B: redirect to exam.tadreb.live/learn/pay/return
  loop every 5 s, up to 30 min
    B->>X: GET /api/pay/status
    X->>O: poll_cart_payment
  end
  O-->>X: paid, fulfilment done
  X->>X: queue Purchase event (CAPI, Events API) with event_id
  X-->>B: paid - refresh my courses
```

### 6.4 Quiz attempt

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant X as BFF
  participant M as Moodle WS (moodle_mobile_app)

  B->>X: GET /api/quiz/{cmid}
  X->>X: check course published and quiz not app-only
  X->>M: mod_quiz_get_quiz_access_information, get_quiz_required_qtypes
  B->>X: POST /api/quiz/{id}/start {password if needed}
  X->>X: keep preflight data in session
  X->>M: mod_quiz_start_attempt {preflightdata}
  M-->>X: attempt (new or in progress)
  X->>M: mod_quiz_get_attempt_access_information
  M-->>X: endtime
  X-->>B: attempt, endtime, server now
  loop each page
    B->>X: GET page n
    X->>M: mod_quiz_get_attempt_data {page, preflightdata}
    M-->>X: question HTML incl. sequencecheck
    X-->>B: sanitised HTML
    B->>X: POST autosave {name/value pairs incl. sequencecheck}
    X->>M: mod_quiz_save_attempt
  end
  B->>X: POST submit
  X->>M: mod_quiz_get_attempt_data (runs expiry handling)
  X->>M: mod_quiz_process_attempt {finishattempt 1}
  alt out of sequence
    X->>M: mod_quiz_get_attempt_data, retry once
  end
  M-->>X: state finished
  X->>M: mod_quiz_get_attempt_review
  X-->>B: result per quiz review options
```

### 6.5 Cross-channel: the same student on app and web

```mermaid
sequenceDiagram
  autonumber
  participant A as Mobile app
  participant X as BFF (web)
  participant O as Odoo
  participant M as Moodle

  A->>O: resolve_moodle_credentials (app keys)
  A->>M: login/token.php
  M-->>A: token T1 (permanent, about 84 days)
  Note over X: later, the same student on the web
  X->>O: resolve_moodle_credentials (same app keys, same mf.mobile_app)
  X->>M: login/token.php
  M-->>X: the same token T1 (reused per user and service)
  X->>O: device_id platform web
  alt device binding on and web class added
    O-->>X: web binding (OTP on first bind, phone slot untouched)
  else binding off
    O-->>X: no-op
  end
  A->>M: mod_quiz_start_attempt
  M-->>A: attempt 42 in progress
  X->>M: mod_quiz_start_attempt
  M-->>X: the same attempt 42 (resume)
  Note over A,X: logout on the web deletes only the web session and never T1
```

## 7. What is new, by system (FR-6 justification)

| System | Change | Justification | Size |
|---|---|---|---|
| Odoo | New module `mf_lms_exam_web`: `get_web_catalog` (courses + public prices, read-only); allowlisted `return_url`; UTM and click-id fields on the account, filled from a new **optional** `attribution` field in `registration_complete` (the app does not send it, so the app is unaffected). Course choice and web texts are **not** in Odoo since 2026-12-03 (D4). | No public price API exists (`CS:369-383`). `return_url` is ignored (`PAY:257`). Attribution must land on the Odoo record (FR-8). | S–M |
| Odoo | `web` device class | **Only if** V1 shows binding enabled; otherwise a web login evicts the phone (`MOB/.../mf_mobile_app_device.py:272-329`) | S |
| Odoo | M0 security fixes S1–S8 in the existing modules, backward-compatible with the app's current calls | Pre-existing; reachable with the public app keys; a marketing launch raises exposure | M |
| Moodle | **None** for the MVP. M0 hardening: bubblesheet `upload_scan` ownership check; `local_odoo` manager-grant and `sso.php` redirect fixes | Pre-existing issues (01 §C.3) | S |
| Mobile app | **None** (hard rule) | — | — |
