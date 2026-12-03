#!/usr/bin/env bash
# Deploy .deploy/ to the app VPS: pre-flight → upload → migrate → switch the `current` symlink → restart exam-api →
# health check → restart exam-site (the public pages, 03 D10; only once its unit is installed) → its health check. Any
# failure after the switch puts the previous release back (and deletes the failed one). Keeps 5 releases. Simplified
# from ECMS Pro scripts/deploy.sh (no Caddy floors).
# Usage: DEPLOY_HOST=<user@app-vps> scripts/deploy.sh [--skip-build]
#        DEPLOY_HOST=<user@app-vps> scripts/deploy.sh --rollback [<release timestamp>]
# DEPLOY_HOST comes from the vault: no host or address is ever written in this repo.
# Overrides for the local rehearsal (scripts/test/deploy.spec.ts): EXAM_HOME (/srv/exam), API_ENV (/etc/exam/api.env),
# API_HEALTH (http://127.0.0.1:3100/api/health), SITE_HEALTH (http://127.0.0.1:3101/__site/health: SITE_PORT of api.env),
# RUN_AS (exam), HEALTH_WAIT (30), DEPLOY_SRC (.deploy).
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); cd "$ROOT"
HOST=${DEPLOY_HOST:?set DEPLOY_HOST (user@app-vps)}
SSH=(ssh -o BatchMode=yes "$HOST")
HOME_DIR=${EXAM_HOME:-/srv/exam}
API_ENV=${API_ENV:-/etc/exam/api.env}
RUN_AS=${RUN_AS:-exam}
TS=$(date +%Y%m%d%H%M%S)
MODE=deploy TARGET=
case "${1:-}" in
  ''|--skip-build) ;;
  --rollback) MODE=rollback; TARGET=${2:-} ;;
  *) echo "usage: $0 [--skip-build] | --rollback [<release timestamp>]"; exit 2 ;;
esac
[[ -z "$TARGET" || "$TARGET" =~ ^[0-9]{14}$ ]] || { echo "--rollback takes a release timestamp such as 20270104120000"; exit 2; }

remote() { # MODE [REL] — the VPS part, read whole by bash before it runs: a dropped connection never stops it halfway
  local cmd
  printf -v cmd '%q ' bash -s -- "$1" "${2:-}" "$HOME_DIR" "${API_HEALTH:-http://127.0.0.1:3100/api/health}" "${HEALTH_WAIT:-30}" "$TS" \
    "${SITE_HEALTH:-http://127.0.0.1:3101/__site/health}"
  "${SSH[@]}" "$cmd" <<'REMOTE'
set -uo pipefail
trap '' HUP PIPE
main() {
MODE=$1; REL=$2; HOME_DIR=$3; HEALTH=$4; WAIT=$5; TS=$6; SITE_HEALTH=$7
CUR=$HOME_DIR/current; RELEASES=$HOME_DIR/releases
LIVE=$(readlink -f "$CUR" || true)

if [ "$MODE" = preflight ]; then
  # the nightly pg_dump holds locks a migration would wait behind
  case $(systemctl is-active exam-backup 2>/dev/null) in
    active|activating|reloading|deactivating) echo "REFUSED: the nightly backup (exam-backup) is running: nothing changed"; exit 1 ;;
  esac
  exit 0
fi
if [ "$MODE" = rollback ]; then
  if [ -z "$REL" ]; then
    REL=$(ls -1d "$RELEASES"/2* 2>/dev/null | sort | awk -v live="$LIVE" '$0 < live' | tail -1)
    [ -n "$REL" ] || { echo "no release older than ${LIVE:-none}: nothing changed"; exit 1; }
  else
    REL=$RELEASES/$REL
  fi
  [ -d "$REL" ] || { echo "no release $REL: nothing changed"; exit 1; }
  [ "$(readlink -f "$REL")" != "$LIVE" ] || { echo "$REL is already live: nothing changed"; exit 1; }
fi

complete() {
  local f
  for f in VERSION apps/api/dist/main.js; do [ -f "$1/$f" ] || { echo "REFUSED: $1 is not a complete release (no $f)"; return 1; }; done
}
activate() {
  ln -sfn "$1" "$CUR"
  systemctl restart exam-api
  for _ in $(seq 1 "$WAIT"); do
    curl -fs --max-time 2 "$HEALTH" >/dev/null 2>&1 && { echo "exam-api healthy: $(head -n1 "$1/VERSION")"; break; }
    sleep 1
  done
  curl -fs --max-time 2 "$HEALTH" >/dev/null 2>&1 || { echo "exam-api UNHEALTHY on $1"; journalctl -u exam-api -n 40 --no-pager 2>/dev/null; return 1; }
  systemctl cat exam-site >/dev/null 2>&1 || { echo "exam-site: no unit installed, skipped"; return 0; }
  # an older release without the site server: stopped, Caddy shows its fallback page for the public pages
  [ -f "$1/apps/api/dist/site/main.js" ] || { systemctl stop exam-site; echo "exam-site stopped: $1 has no site server"; return 0; }
  systemctl restart exam-site
  # healthy = listening with its snapshot loaded (it opens the port only then)
  for _ in $(seq 1 "$WAIT"); do
    curl -fs --max-time 2 "$SITE_HEALTH" >/dev/null 2>&1 && { echo "exam-site healthy: $(head -n1 "$1/VERSION")"; return 0; }
    sleep 1
  done
  echo "exam-site UNHEALTHY on $1"; journalctl -u exam-site -n 40 --no-pager 2>/dev/null; return 1
}

# the log may hold journal lines: readable by root only
(umask 077 && : >> "$HOME_DIR/deploy-$TS.log")
exec > >(tee -a "$HOME_DIR/deploy-$TS.log") 2>&1
complete "$REL" || exit 1
PREV=$LIVE
echo "→ $MODE: ${PREV:-none} → $REL"
if activate "$REL"; then
  # keep 5: this one, the previous one and the 3 newest others (names are upload timestamps)
  [ "$MODE" = deploy ] && { ls -1d "$RELEASES"/2* 2>/dev/null | sort -r | grep -vxF -e "$REL" -e "${PREV:-/none}" | tail -n +4 | xargs -r rm -rf; }
  exit 0
fi
echo "FAILED on $REL → back to ${PREV:-none}"
if [ -n "$PREV" ] && complete "$PREV" && activate "$PREV"; then
  echo "rolled back: $(head -n1 "$PREV/VERSION")"
  [ "$MODE" = deploy ] && rm -rf "$REL" && echo "removed $REL"
else
  echo "NOT rolled back: check by hand (exam-api on $REL)"
fi
exit 1
}
main "$@"
REMOTE
}

if [[ $MODE == rollback ]]; then
  remote rollback "$TARGET"
  echo "✓ rolled back"; exit 0
fi

[[ "${1:-}" == "--skip-build" ]] || bash scripts/release.sh
SRC=${DEPLOY_SRC:-.deploy}
[[ -f $SRC/VERSION ]] || { echo "no $SRC/VERSION: run scripts/release.sh"; exit 1; }
REL=$HOME_DIR/releases/$TS
UP=$HOME_DIR/releases/.upload-$TS
q() { printf '%q' "$1"; }

echo "→ pre-flight"
remote preflight

echo "→ upload $(head -n1 "$SRC/VERSION") to $REL"
# into a staging name, renamed once complete: an upload cut short never looks like a release
"${SSH[@]}" "rm -rf $(q "$HOME_DIR/releases")/.upload-* && mkdir -p $(q "$UP")"
rsync -az --delete "$SRC/" "$HOST:$UP/"
"${SSH[@]}" "chown -R root:root $(q "$UP") && chmod -R a+rX,go-w $(q "$UP") && [ ! -e $(q "$REL") ] && mv $(q "$UP") $(q "$REL")"

echo "→ migrate"
if ! "${SSH[@]}" "cd $(q "$REL/apps/api") && sudo -u $(q "$RUN_AS") node --env-file=$(q "$API_ENV") dist/cli/migrate.js"; then
  # migrations are expand-only: the live release keeps running on whatever applied
  "${SSH[@]}" "rm -rf $(q "$REL")" && echo "MIGRATION FAILED: nothing switched, $REL removed"
  exit 1
fi

echo "→ switch + restart"
remote deploy "$REL"
echo "✓ deployed"
