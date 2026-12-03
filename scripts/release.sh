#!/usr/bin/env bash
# Build a self-contained release into .deploy/ (run on linux-x64, in an ext4 checkout: never node_modules on NTFS).
# Layout = the repo's: .deploy/{package.json, package-lock.json, node_modules, apps/api/{dist,drizzle}, packages/shared/{package.json,dist}, apps/web/{browser,admin},
# static (Caddy's fallback page), VERSION}, so production installs exactly the locked versions (`npm ci`). Pattern: ECMS Pro scripts/release.sh.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); cd "$ROOT"

rm -rf packages/shared/dist apps/api/dist apps/web/dist apps/web/dist-admin && npm run build
[[ -f apps/api/dist/main.js && -f apps/api/dist/cli/migrate.js && -f apps/api/dist/site/main.js ]] || { echo "the API build is incomplete"; exit 1; }
[[ -f apps/web/dist/browser/index.html && -f apps/web/dist/browser/i18n/ar.json && -f apps/web/dist/browser/site.css && -f apps/web/dist/browser/site.js ]] || { echo "the web build is incomplete"; exit 1; }
[[ -f apps/web/dist-admin/browser/index.html && -f apps/web/dist-admin/browser/i18n/ar.json && -f apps/web/dist-admin/browser/site.css && -f apps/web/dist-admin/browser/site.js ]] || { echo "the admin build is incomplete"; exit 1; }

rm -rf .deploy && mkdir -p .deploy/apps/api .deploy/apps/web .deploy/packages/shared
cp package.json package-lock.json .deploy/
cp apps/api/package.json .deploy/apps/api/
cp -r apps/api/dist apps/api/drizzle .deploy/apps/api/
cp -r packages/shared/package.json packages/shared/dist .deploy/packages/shared/
# the SPAs are static files only (Caddy serves apps/web/browser and apps/web/admin); package.json keeps the lock in step
cp apps/web/package.json .deploy/apps/web/
cp -r apps/web/dist/browser .deploy/apps/web/
cp -r apps/web/dist-admin/browser .deploy/apps/web/admin
cp -r deploy/static .deploy/static
(cd .deploy && npm ci --omit=dev --workspace @exam/api --ignore-scripts --no-audit --no-fund --loglevel=error)
{ git rev-parse --short HEAD 2>/dev/null || echo "uncommitted"; date -u +%FT%TZ; } > .deploy/VERSION
du -sh .deploy
