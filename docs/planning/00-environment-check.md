# 00 — Environment check

> Planning document for exam.tadreb.live. It was written from read-only inspection on 2026-12-03 and contains no secret values. Every secret is named by its role only.

## 1. Where this was run

| Fact | Value | How it was checked |
|---|---|---|
| Host | Owner's developer workstation (`msdeek`), Ubuntu 24.04.5, 12 CPU, 62 GiB RAM | `hostnamectl`, `/proc` |
| Disk | `/mnt/D` is an NTFS partition (fuseblk) | `findmnt` |
| Desktop services running | cups, anbox, smbd, cloudflared | `systemctl list-units` |

**This machine is not the application VPS.** The brief asks "what is installed on this VPS"; the answer for the real servers is under *Needs verification* (§7). The app VPS and the DB VPS were **not** contacted (hard rule 2).

## 2. Required paths

| Path | Status | Notes |
|---|---|---|
| `/mnt/D/Dev27/moodle` (+ `moodle/Custommodules`) | present | Moodle tree is `/mnt/D/Dev27/moodle/moodle`. Custom plugins live in `Custommodules/public/` (the source of truth) and are copied into `moodle/public/`. |
| `/mnt/D/Dev27/odoo19/mediafish/mediafish_lms` | present | Its own git repo, placed on the Odoo addons path. |
| `/mnt/D/Dev27/MobileApps/tadreblive` | present | The app is in `moodleapp/`. **Read only; never changed.** |
| `/mnt/D/tadrebliveECMS-Pro` | present | npm-workspaces monorepo. |
| `/mnt/D/tadrebliveEXAM/Cereditional.txt` | present | Read with values masked. No value was printed or stored. |

## 3. Versions found in the code

| System | Version | Evidence |
|---|---|---|
| Moodle | 5.2.4+ (Build 20261021), `$version 2026042004.03`, branch 502, **`public/` layout** | `moodle/public/version.php` |
| Moodle custom plugins | auth_mfphone, block_mediafish_feed, local_attendancews, local_mediafish_cover, local_mediafish_odoo, local_mediafish_pagebuilder, local_messageattach, local_odoo, mod_bubblesheetquiz, mod_video, theme_mediafish_theme, qtype_mfaiessay, qtype_combined, plus the Angular "islands" frontend | `Custommodules/public/**/version.php`, `Custommodules/frontend/islands.json` |
| Odoo | 19.0 Community (`version_info (19,0,0,FINAL)`) + Enterprise | `odoo/odoo/release.py` |
| Odoo LMS modules | `mf_lms_api` 19.0.1.16.0, `mf_lms_cart` 19.0.1.12.0, … | each `__manifest__.py` |
| Payment modules | separate repo `mediafish_accounting` (`mf_payment_fawry`, `mf_payment_opay`, …) | directory listing |
| Mobile app | fork of moodlehq/moodleapp **5.1.1**: 56 commits on top of tag `v5.1.1` (merge-base `aead6d742e`), app version 27.0.0.6 / 2700006, id `live.tadreb.www` | `package.json`, `config.xml`, `git merge-base` |
| App stack | Angular 20.3.2, Ionic 8.7.5, cordova-android 14.0.1, cordova-ios 7.1.1, TS 5.9.2. `wsservice: moodle_mobile_app`, `onlyallowlistedsites: true`, one site `https://www.tadreb.live`. Has a Windows desktop variant and a browser build. | `moodle.config.json`, `package.json` |
| ECMS Pro web | Angular 22.2.1 (zoneless, no Angular SSR), Taiga UI 5.26.0, Transloco 8.4.0, Rubik Variable | `apps/web/package.json` |
| ECMS Pro API | NestJS 12.1.2, drizzle-orm 0.45.3, zod 4.6.5, @nestjs/throttler 6.7.1, pg | `apps/api/package.json` |
| ECMS Pro runtime | Node 22.22.3 (`.nvmrc`), TypeScript 6.0.3, PostgreSQL 18, Caddy, systemd, Vitest, Playwright | `package.json`, `deploy/` |

### Workstation runtimes (this machine only)
PHP 8.3.6, Python 3.12.3, Node 22.22.2, npm 10.9.7, yarn 1.22, PostgreSQL 18 server and psql 19 client, MariaDB, Redis 7.0.15, nginx, haproxy, Docker 29.10, certbot 2.9.

## 4. How each system is deployed today

| System | Mechanism | Evidence | Gap |
|---|---|---|---|
| Moodle custom plugins | `Custommodules/bin/mf` runs `rsync -a --delete Custommodules/public/<plugin>/ → moodle/public/<plugin>/`. `bin/mf release` = build islands, sync, `admin/cli/upgrade.php`, purge caches, build theme CSS. The islands build in an ext4 mirror (`$HOME/.cache/mediafish-frontend`) because `node_modules` must not live on NTFS. | `Custommodules/bin/mf:23,74-97` | The `PLUGINS` map covers only `theme` and `pb` (pagebuilder). The other 12 plugins have no tracked deploy step: they are byte-identical in `moodle/public/` but untracked (`??`) in the Moodle git. |
| Moodle web server | nginx vhost serves `www.tadreb.live` and 301-redirects **every other `*.tadreb.live`** to www | `Custommodules/tadreb.live.conf:5-7,52-63` | `exam.tadreb.live` needs its own DNS record and server block. |
| Odoo LMS | separate git repo on the addons path; upgrade with `odoo-bin -c <conf> -d <db> -u <modules> --stop-after-init` under systemd unit `odoo19` | `/mnt/D/Dev27/odoo19/DEPLOYMENT_GUIDE.md`, `mediafish_lms/CLAUDE.md` §9 | — |
| ECMS Pro | `scripts/deploy.sh` builds a release directory, switches the symlink, restarts the systemd units and supports rollback. Runtime config in `/etc/ecms/api.env` (`EnvironmentFile=`) plus `LoadCredential=` for the DB CA. Nightly `deploy/ecms-backup.sh`. Caddy in front. | `deploy/systemd/ecms-api.service:10`, `ecms-site.service:20-28`, `docs/OPS.md` | `deploy.sh` ships code only; units, Caddyfile and backup are installed by hand. The only CI workflow builds desktop installers. |

## 5. Infrastructure inventory from `Cereditional.txt` (by role; no values)

| # | Role | What it implies |
|---|---|---|
| 1 | GitHub SSH remote for this project | Matches this repo's `origin` (`mediafish-agency/tadrebliveEXAM`). |
| 2 | App VPS access entry (user@host plus a short field) | One server intended for the application. |
| 3 | Primary domain | `tadreb.live`. |
| 4 | Database VPS access entry (user@host plus a short field) and its **private IP** | A private network/VPC between the app VPS and the DB VPS. |
| 5 | DigitalOcean Spaces: region, access key, secret key, bucket name, object-path prefix, origin endpoint, CDN endpoint | Object storage + CDN for static assets and backups. |

**Not in the file, but needed later:**
- DB name, user and password for the new app;
- Odoo API connection details for the BFF (the app keypair is already in the app bundle; see 01 §A.1);
- SMTP;
- Turnstile/captcha keys;
- GA4 / Meta / TikTok IDs and the Conversions API (CAPI) token;
- monitoring credentials.

Payment-gateway keys stay in Odoo and are **not** needed by the website.

## 6. Hygiene findings and secrets-management recommendation

**Findings:**
1. `Cereditional.txt` is untracked in this repo **and there is no `.gitignore`**, so one `git add .` would publish it.
2. A second copy exists in `/mnt/D/tadrebliveECMS-Pro`.
3. The app folder holds signing material (`tadreblive.jks`, `*.key`) next to the source.
4. `smbd` is running on this workstation. If `/mnt/D` is shared over SMB, all of the above is readable on the LAN.

**Recommendation:**

| Step | What | When |
|---|---|---|
| 1 | Add a `.gitignore` covering `Cereditional.txt`, `*.env`, `*.jks`, `*.key`, `*.pem` to this repo; confirm the same in ECMS Pro. | First commit of M1 |
| 2 | Move every credential into a password manager vault (Bitwarden or 1Password; one vault per environment). Delete both plaintext copies. | Before M1 |
| 3 | **Rotate** what has lived in plaintext: DO Spaces keys, VPS passwords, DB VPS password. | Before M1 |
| 4 | Server runtime secrets follow the ECMS pattern: a root-owned `0600` `/etc/exam/api.env` loaded with `EnvironmentFile=`, and `LoadCredential=` for files (DB CA). Nothing secret in the repo or in the SPA bundle. | M1 |
| 5 | Prefer SSH keys over passwords for both VPSs; disable password SSH. | M1 |
| 6 | Move the app signing keystore out of the source tree into the vault (the app itself is not changed). | Any time |
| 7 | Check that SMB shares do not expose `/mnt/D`. | Now |

## 7. Needs verification (production; owner decides how to check)

| # | Item | Why it matters | Where it is read |
|---|---|---|---|
| V1 | Odoo `device_binding_enabled` and `device_legacy_auto_move` on the production `mf.mobile_app` record | Decides whether a web login evicts the phone binding (01 §B.4) | Odoo backend → mobile app record |
| V2 | Moodle `passwordchangetokendeletion`, `tokenduration` | Whether a password rotation kills the shared token on every channel | Site admin → Security |
| V3 | Moodle quiz defaults: `autosaveperiod`, `graceperiodmin`, overdue handling; which qtypes the real exams use | Web player scope and timer behaviour | Site admin → Plugins → Quiz; SQL count on `mdl_question.qtype` |
| V4 | Which `mf.mobile_app` record the app uses; its `app_type` (must be `lms`); which payment methods and rails are enabled; Fawry mode (hosted vs server_side) | Web payments design | Odoo backend |
| V5 | Where Moodle, Odoo and PeerTube are hosted; whether the "app VPS" in the credentials is new or already runs something (ECMS docs mention an Ubuntu 26.04 VPS); DB VPS PostgreSQL version and free capacity | Deployment design (03 §5) | SSH (owner) |
| V6 | DNS: is there a wildcard `*.tadreb.live` record? | `exam.` and `admin.` records must point at the right host | DNS provider |
| V7 | Which Moodle account and service Odoo uses for its WS token (`mf_lms_base/models/moodle_instance.py:86-93,341-358`) | It may be the mobile service, which shares one token per user | Odoo backend → Moodle instance |
| V8 | Expected peak of concurrent exam takers, and the exam calendar | Load-test target (05 §3) | Owner |
| V9 | Whether a staging Odoo DB and Moodle copy exist | All contract and E2E tests need one | Owner |
