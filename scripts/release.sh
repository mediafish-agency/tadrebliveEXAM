#!/usr/bin/env bash
# Build a self-contained release into .deploy/ (run on linux-x64, in an ext4 checkout: never node_modules on NTFS).
# Layout = the repo's: .deploy/{package.json, package-lock.json, node_modules, apps/api/{dist,drizzle}, VERSION}, so
# production installs exactly the locked versions (`npm ci`). Pattern: ECMS Pro scripts/release.sh.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); cd "$ROOT"

rm -rf apps/api/dist && npm run build
[[ -f apps/api/dist/main.js && -f apps/api/dist/cli/migrate.js ]] || { echo "the API build is incomplete"; exit 1; }

rm -rf .deploy && mkdir -p .deploy/apps/api
cp package.json package-lock.json .deploy/
cp apps/api/package.json .deploy/apps/api/
cp -r apps/api/dist apps/api/drizzle .deploy/apps/api/
(cd .deploy && npm ci --omit=dev --workspace @exam/api --ignore-scripts --no-audit --no-fund --loglevel=error)
{ git rev-parse --short HEAD 2>/dev/null || echo "uncommitted"; date -u +%FT%TZ; } > .deploy/VERSION
du -sh .deploy
