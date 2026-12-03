# 04 — Product scope

> What ships when. MVP = the smallest product that meets FR-1 to FR-8 and can run paid campaigns. Each feature lists user value, marketing value, dependencies, effort (S ≤ 3 dev-days, M ≤ 2 weeks, L > 2 weeks), risk, and whether it needs a **Moodle or Odoo change** or is **frontend/BFF only**.

## 1. Pushback: what the MVP deliberately leaves out, and why

| Asked for or implied | MVP decision | Reason |
|---|---|---|
| admin.exam.tadreb.live | ~~Not in the MVP~~ **In the MVP (owner, 2026-12-03)**: course choice and website content only (03, D4, D6, D10) | Prices, students and payments stay in the Odoo backend |
| Videos and lessons on the web | **Not in the MVP** | The site is for exams. PeerTube embeds are permanent and public (01 §C.3); putting them on a marketing site widens the leak. |
| Every question type | Only the types in use (multichoice, truefalse, shortanswer, numerical, match, gapselect, multianswer, combined, essay, mfaiessay) | The local DB uses 3 types (146 / 3 / 4). Drag-and-drop types wait for real demand (confirm with V3). |
| SSO into Moodle's quiz pages | **Not built** | It needs a new Moodle plugin. The native player covers every type in use. |
| Every payment rail | Fawry hosted card, refcode, wallet, activation codes | Covers card + cash + prepaid. QR/myFawry/Apple Pay add little on desktop. |
| Separate web accounts | **Never** | FR-2; the same `mf.mobile_app` gives one identity by construction |

## 2. MVP

| Feature | User value | Marketing value | Depends on | Effort | Risk | Change needed |
|---|---|---|---|---|---|---|
| **Professional public website** at `/` (home, about, contact, landing pages, course pages), server-rendered by site-kit; editable blocks (hero, features, steps, FAQ, testimonials, stats, call-to-action, courses…); the chosen courses with public "from" prices; "Log in" / "Register" lead to `/learn/`; JSON-LD `Course`/`Offer`, sitemap, canonical URLs, hreflang ar/en | Understand the offer and find the right exam package before logging in | Organic search; landing pages for ads, edited without a release | `get_web_catalog` (`mf_lms_exam_web`) for prices; the admin site | L | Medium (size of the ECMS copy) | **Odoo** (one read-only call) + frontend/BFF |
| **Admin site** admin.exam.tadreb.live: admin accounts with password + authenticator code, choose and order courses, page editor with live preview, publish and version history, header/footer, media library, audit log | — | Marketing edits the site and the course offer without developers | ECMS Pro auth/TOTP and CMS (copied) | L | Medium (a new privileged surface) | BFF/frontend only |
| **Phone registration** identical to the app (9 steps, OTP SMS→WhatsApp, international numbers) | Sign up from a laptop | Converts ad clicks immediately | M0 fixes S1/S2 | M | Medium (SMS cost abuse) | BFF/frontend only (Odoo unchanged except M0) |
| **Login, multi-account picker, forgot password** | One account everywhere | — | — | M | Medium (enumeration and brute force → BFF limits) | BFF/frontend only |
| **Web device class** | A web login does not log the phone out | — | V1 = binding on | S | Low | **Odoo** (small; conditional) |
| **Cart + checkout + Fawry hosted card + refcode + wallet + activation codes**, polling, return page | Buy on the web; the course appears in the app too | Purchase conversion; revenue attribution | `return_url` allowlist in `mf_lms_exam_web` | M | Medium (payment edge cases) | **Odoo** (small) + BFF/frontend |
| **My courses / my purchases** | See what is active and until when | Renewal prompts | — | S | Low | BFF/frontend only |
| **Exam player** (start/resume, server-time timer, autosave, submit, review, password quizzes, "take this in the app" card, watermark) | Take exams on a big screen; resume on the phone | Core product promise | per-quiz "app only" flag in the admin site (03, D4) | L | High (correctness under time pressure) | BFF/frontend only |
| **Tracking v1:** GA4, Meta Pixel + Conversions API (server-side, deduplicated by `event_id`), UTM and click ids (`fbclid`, `gclid`, `ttclid`) saved first-touch and written to the Odoo account at registration | — | Measurable CAC/ROAS; optimisation signals for Meta | Consent banner; Odoo attribution fields | M | Medium (privacy) | **Odoo** (fields) + BFF outbox |
| **Consent banner** (essential always; analytics and marketing opt-in) | Privacy control | Required before pixels fire | — | S | Low | Frontend only |
| **Arabic RTL + English**, ECMS "Signal" look, dark mode | Native feel | Brand consistency with app and ECMS | ECMS tokens | S | Low | Frontend only |
| **Basic SEO hygiene:** Lighthouse ≥ 95 SEO, Core Web Vitals green on public pages, OpenGraph/Twitter cards, `robots.txt`, 301 rules | — | Shareable links; ranking | — | S | Low | Frontend only |

**MVP Moodle changes: none.** MVP Odoo changes: `mf_lms_exam_web` (+ web device class if needed), plus the M0 security fixes.

## 3. Phase 2

| Feature | User value | Marketing value | Depends on | Effort | Risk | Change needed |
|---|---|---|---|---|---|---|
| TikTok Pixel + Events API | — | TikTok campaigns (a large audience for this age group) | Tracking outbox (MVP) | S | Low | BFF only |
| ~~Landing-page blocks edited in Odoo~~ Moved into the MVP as the admin site's page editor (03, D10). Still Phase 2: blog and help articles, redirects, scheduled publishing | Clearer offer | Content marketing | ECMS CMS pieces left behind in D10 | M | Low | BFF/frontend only |
| Course bundles pages + bundle checkout | Cheaper packages | Higher order value | Bundles exist in Odoo (`mf.moodle.course.collection`) | S | Low | BFF/frontend |
| Fawry QR / mobile wallet, Paymob Apple Pay | More ways to pay | Fewer abandoned carts | Rails exist | S | Low (Paymob poll gap) | BFF/frontend |
| Results dashboard (attempt history, best grades, weak topics) | Track progress | Retention, renewals | Moodle grades WS | M | Low | BFF/frontend |
| Email receipts and renewal reminders (Odoo mail) | Clear records | Win back expiring students | Email on account (optional today) | S | Low | **Odoo** (templates) |
| Referral codes | Share with friends | Cheap acquisition | Odoo coupon model | M | Medium (abuse) | **Odoo** |
| "Open in app" deep links on course pages | Jump to the app | App installs | Custom scheme `tadreblive://` (no universal links) | S | Low | Frontend only |
| Drag-and-drop qtypes in the player | More exam formats | — | Demand (V3) | M | Medium | Frontend only |

## 4. Phase 3

| Feature | User value | Marketing value | Depends on | Effort | Risk | Change needed |
|---|---|---|---|---|---|---|
| Videos on the web with **student PeerTube token-gating** (short-lived, per-user tokens; private videos) | Study and test in one place | Full-platform pitch | New token flow; PeerTube private videos | L | High | **Moodle** (`mod_video` change) + **Odoo** or BFF |
| SSO fallback into Moodle quiz pages for exotic qtypes | Every quiz type works | — | New Moodle local plugin (one-time login key) | M | Medium | **Moodle** (new plugin) |
| Optional proctoring for high-stakes exams | Fairness | Credibility | Vendor, PDPL review | L | High | Vendor + frontend |
| Web push notifications | Reminders | Re-engagement | Service worker | M | Low | Frontend/BFF |

## 5. Definition of done for the MVP
1. A new student registers on the web and **logs into the app** with the same phone and password (FR-1, FR-2).
2. An app student **logs into the web** with the same credentials; no second account appears in Odoo.
3. Only courses chosen and published at admin.exam.tadreb.live are visible or buyable on the web, and only their quizzes can be taken there (FR-3).
4. A web purchase with each MVP rail creates the same Odoo cart, receipt and Moodle enrolment as an app purchase (FR-4).
5. An attempt started on the web resumes in the app (and the reverse) with the same answers and the server-side deadline (FR-5).
6. No Moodle plugin added. One Odoo module added, each change justified in 03 §7 (FR-6).
7. UI uses the ECMS stack and "Signal" tokens (FR-7).
8. Lighthouse SEO ≥ 95 on public pages. `Purchase` is recorded once in Meta, deduplicated between Pixel and CAPI. UTM is visible on the Odoo account (FR-8).
