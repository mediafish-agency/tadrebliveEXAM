# 07 — Open questions

> Decisions and facts the owner must supply, grouped by priority. Each has a **recommended answer** so a "yes" is enough to proceed.
>
> - **P0** blocks M0–M2.
> - **P1** blocks M3–M7.
> - **P2** can wait until after launch.
>
> "V" numbers refer to *Needs verification* in [00](00-environment-check.md) §7.

## P0: answer before work starts

| ID | Question | Why it matters | Recommended answer |
|---|---|---|---|
| Q-P0-1 | Does the website use the **same `mf.mobile_app` record** as the app? | Logins, carts, prices, services and idempotency are per app (01 §B.2, §B.5). A new record means separate passwords and carts. | **Yes, the same record** (03, D1). |
| Q-P0-2 | Is `device_binding_enabled` on in production, and what is `device_legacy_auto_move`? (V1) | If binding is on, a web login takes the phone's slot and can rotate the Moodle password (01 §B.4). | **Check now.** If on, approve a `web` device class in `mf_lms_exam_web`: the first web bind needs an OTP, never rotates the password, and leaves the phone slot alone. |
| Q-P0-3 | Production `passwordchangetokendeletion` and `tokenduration`? (V2) | Decides whether a password change (device move, forgot password) logs out every channel. | **Leave as they are.** The design treats `invalidtoken` as "log in again" either way. Just record the values. |
| Q-P0-4 | Approve the **M0 security fixes** (05 §2) before the public launch, including the S3 approach: map `device_token → account` at login, run 2 weeks log-only, then enforce? | The account-takeover chain (S3+S4) is reachable today with the public app keys. Marketing raises attention. | **Yes.** Public launch is blocked on S1–S6. S7 can follow within a month. |
| Q-P0-5 | Is there a **staging** Odoo database and Moodle copy? (V9) | Every contract, E2E and regression test needs one. | **Create one** from a production snapshot with **phones, emails and every password scrubbed**: app and Moodle passwords are plaintext today (S7). Payment providers in sandbox mode. |
| Q-P0-6 | May we run a **production smoke test** with 2 test accounts and the real app (one small real payment, then refunded by hand)? | The app always points at production (`moodle.config.json`), and rebuilding it for staging would change the app (hard rule). Cross-channel parity can only be proven end-to-end in production. | **Yes**, during the dark-launch step (06 §5). |
| Q-P0-7 | Which server runs the website? Is the "app VPS" in the credentials new and dedicated? What else runs on the DB VPS? (V5) | Capacity, isolation from Moodle at exam peaks, backup placement | **Dedicated app VPS** (start at 2 vCPU / 4 GB). The exam DB lives on the DB VPS in its **own database and role**, reachable only over the private network. |
| Q-P0-9 | May the team start the Odoo module **`mf_lms_exam_web`** now, with only the read-only `get_web_catalog` call (on a branch of `mediafish_lms`, tested on `m0_lms_test`, never on production)? | Public prices and the admin's course picker need it (03, D4); editing `mediafish_lms` beyond M0 needs the owner's OK | **Yes.** Until it ships the site shows "prices after login" and the admin types Moodle course ids. |
| Q-P0-8 | Approve moving `Cereditional.txt` into a password-manager vault and **rotating** the credentials it holds? | Plaintext on an NTFS drive with SMB running; no `.gitignore` here (00 §6) | **Yes, before M1.** |

## P1: answer before the milestone named

| ID | Question | Why it matters | Recommended answer | Needed by |
|---|---|---|---|---|
| Q-P1-1 | ~~Accept no admin.exam.tadreb.live in the MVP?~~ | — | **Answered 2026-12-03: no.** The admin site is in the MVP, with its own accounts (password + authenticator code); the course choice is kept in the exam database; the website content is editable there (03, D4, D6, D10). | M3 |
| Q-P1-2 | Which payment rails on the web at launch? | Scope and PCI | **Fawry hosted card, refcode (Fawry/OPay), LMS wallet, activation codes.** Never Fawry `server_side` on the web. QR and Apple Pay in Phase 2. | M4 |
| Q-P1-3 | Approve the Odoo change that honours an **allowlisted `return_url`**? | Today providers land on an Odoo page (`PAY:257`); conversion suffers | **Yes** (fallback: open in a new tab and poll). | M4 |
| Q-P1-4 | ~~Approve a public catalog + base price endpoint (`get_web_catalog`)?~~ | Pricing needs a known student today (`CS:369-383`) | **Answered 2026-12-03: yes,** visitors see prices ("from" the lowest line). Start of the Odoo work: Q-P0-9. | M3 |
| Q-P1-5 | Default for exams on the web: allowed, or app-only unless enabled? | Screenshot risk vs reach (03, D7) | **Allowed by default, with a per-quiz "app only" flag.** For the first 2 weeks after launch, app-only unless the owner opts a quiz in. | M5 |
| Q-P1-6 | Confirm **no videos** on the web until PeerTube token-gating exists. | Embed URLs are permanent and public (01 §C.3) | **Confirm.** Meanwhile turn guest access off on paid courses (MS3). | M3 |
| Q-P1-7 | Languages at launch? | Content and SEO effort | **Arabic (default, RTL) + English.** The app already speaks both (`APP/src/core/services/odoo-api.ts:700-701`). | M3 |
| Q-P1-8 | Expected **peak concurrent exam takers**, and the exam calendar? (V8) | Load-test target; launch timing away from big exams | Owner gives N. **We test at 2×N**, and **launch outside a major exam week**. | M7 |
| Q-P1-9 | Legal: tracking and ad-platform data for **minors**. Is parental consent needed, and from what age, under PDPL 151/2020? | Registration collects parent info, so many users are minors | **Get a legal opinion before ads start.** Meanwhile: consent banner, nothing before consent, hashed identifiers only. | M6 |
| Q-P1-10 | Do Odoo and Moodle have tested backups and restore drills? | They hold all real data; the website adds traffic to them | **Verify and write down RPO/RTO**; schedule a restore drill. | M7 |
| Q-P1-11 | Which question types do production exams actually use? (V3) | Player scope (drag-and-drop types not in MVP) | **Run a read-only count per `qtype`** on production. If drag-and-drop shows up, move it into M5 or flag those quizzes app-only. | M5 |
| Q-P1-12 | Captcha provider? | Needed before OTP sends (SMS cost) | **Cloudflare Turnstile** (free, no image puzzles, privacy-friendlier). | M2 |
| Q-P1-13 | Must web registration keep **all 9 steps** (FR-1 says "exactly like the app")? | A shorter funnel converts better, but parity is a requirement and Odoo collects the data in those steps | **Keep parity for the MVP** and measure drop-off per step. Shortening later (finish the profile after purchase) would need an Odoo change. Decide with data in Phase 2. | M2 |
| Q-P1-15 | Who gets **admin accounts** at launch (names and emails)? | Accounts are created on the server, one per person, never shared | The owner plus one marketing editor; more later with the same command. | M3 |
| Q-P1-16 | **Brand assets** for the website: logo (SVG), colours, photos, the app-store links? | A professional site needs real assets; ECMS's mock screens are not reused | The owner sends them, or the team copies the logo and colours from the app's resources (read-only) for review. | M3 |
| Q-P1-17 | Should admin.exam.tadreb.live also be limited to **office IP addresses**? | An extra wall in front of a privileged site | **Not required**: password + authenticator code + login limits. Add an IP list in Caddy if the owner prefers. | M3 |
| Q-P1-14 | Who holds the **Meta Business / GA4 / TikTok** accounts, and may the BFF hold a CAPI access token? | Server-side events need a token in the BFF environment | **The owner creates the datasets** and gives a system-user token, stored in the vault. | M6 |

## P2: after launch

| ID | Question | Recommended answer |
|---|---|---|
| Q-P2-1 | Who writes SEO and landing-page copy, and how often? | The marketing owner, in the admin site: one page per chosen course at launch. Articles need the blog, which is not in the MVP (03, D10). |
| Q-P2-2 | When does TikTok Pixel + Events API come? | Phase 2, once Meta CAPI is proven (same outbox) |
| Q-P2-3 | Which secrets manager? | Bitwarden or 1Password organisation vault. Servers read env files that ops keeps in the vault. |
| Q-P2-4 | Add every custom Moodle plugin to `bin/mf` with tracked deploys? | Yes; part of M0 task 9 |
| Q-P2-5 | Server-side GTM? | No. The BFF outbox already sends server events. |
| Q-P2-6 | Error-tracking SaaS (for example Sentry)? | Not for the MVP (privacy). Structured logs + alerts first. |
| Q-P2-7 | Proctoring for high-stakes exams? | Not before Phase 3, and only after a legal and privacy review |
| Q-P2-9 | Unenrol on refund or expiry (today Odoo only marks a refund; expiry relies on `timeend`)? | Out of web scope. Raise it with the Odoo team: refunds keep access today (01 §B.5). |

## Assumptions made in this plan (correct any that are wrong)

1. The app's production `mf.mobile_app` record has `app_type='lms'` (needed so the generic cart endpoints stay closed; `LMS/mf_lms_cart/models/generic_cart_lms_guard.py`).
2. Fawry hosted (`express_checkout`) is enabled and configured in production (V4).
3. The production Moodle uses the same `moodle_mobile_app` service and quiz settings as the local copy (V2, V3).
4. A Cloudflare account exists or can be created for Turnstile. `cloudflared` runs on the workstation, which suggests Cloudflare is already in use.
5. The exam site serves Egypt first; the currency is the Odoo company currency (`mf.moodle.course.currency_id`).
6. **Added 2026-12-03:** the web shows **only the chosen courses** on every screen (catalog, course pages, cart, My courses, exams), even for a student enrolled in other courses through the app. The app is unchanged and still shows everything.
