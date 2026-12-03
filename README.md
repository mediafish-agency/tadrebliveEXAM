# exam.tadreb.live

The web channel of tadreb.live: phone registration, purchases and Moodle exams, with the same accounts as the mobile app.
The plan, decisions and open questions are in [docs/planning/](docs/planning/) (approved 2026-12-03).

**Status: M1 (foundations) and the M2 identity routes, BFF part.** `apps/api` is the NestJS BFF. It contains:
- `OdooClient`: the app's `/api/call` protocol, plus a callname allowlist;
- `MoodleClient`: `token.php`, REST, and a sandboxed file proxy;
- server-side sessions, CSRF, a per-IP rate limit;
- `/api/health` and `/api/ready`;
- identity (`src/identity/`):
  - `/api/register/*`: start, signup + OTP, the steps, complete → logged in;
  - `/api/auth/*`: login, account picker, forgot password, change password, logout, me;
  - `/api/lookups/*`: countries, states, education options;
  - the per-phone, per-identifier and per-IP limits of 05 §3 (`core/rate-limit.ts`), and Turnstile before every OTP send and after 3 failed logins.

As built, one deviation from 05 §3: a locked login answers `429 too_many_attempts`, not the generic error. The lock counts any identifier, so it reveals nothing about whether an account exists.

**Before launch:** if `device_binding_enabled` is on in production (00 V1), a web login takes the student's `mobile` device slot. The BFF never asks Odoo to move a binding, and answers `device_not_allowed` instead. The `web` device class (02 I14, `mf_lms_exam_web`) is needed first.

The SPA (`apps/web`) comes next with the M2 screens, and the public pages (`apps/site`) with M3.

## Build on ext4, never on NTFS

This checkout lives on an NTFS drive, and `node_modules` must not. Do as ECMS Pro does: work in a git worktree under `~/` (for example `git worktree add ~/exam-wt/<branch>`), or rsync the source to an ext4 folder. Then install and run there.

## Commands (Node 22.22.3, `.nvmrc`)

| What | Command |
|---|---|
| Install | `npm ci` |
| Local database (Postgres 18, port 5434) | `docker compose up -d db` |
| Typecheck | `npm run typecheck` |
| Tests (the integration tests need the local database) | `npm test` |
| One test file | `npx vitest run apps/api/test/odoo-client.spec.ts` |
| New migration after a schema change | `npm run db:generate` |
| Run the API | `cp deploy/api.env.example apps/api/.env`, fill in staging values, then `npm run build && npm run migrate && npm start -w @exam/api`. On this workstation, take Odoo from the app's own config instead of copying its keys: `ODOO_APP_CONFIG=<app>/moodleapp/moodle.config.json` and `ODOO_ENV=test` (the app's test Odoo, `localodoo.tadreb.live` = this workstation's Odoo on port 8018) |
| Release / deploy | `npm run release`, then `DEPLOY_HOST=<user@app-vps> npm run deploy` (or `-- --rollback`) |

## Rules that hold in this repo

- **The mobile app is never changed.** The BFF speaks the app's protocol as it is.
- **No production upstream from a dev box.** `ODOO_URL` and `MOODLE_URL` have no default.
- **No secret in git.** Hosts, keys and passwords come from the vault and live in `/etc/exam/api.env` on the server.
