#!/usr/bin/env bash
# Nightly logical backup of the exam database (05 §10): pg_dump -Fc into BACKUP_ROOT, 14 daily + 8 weekly kept.
# Runs as user exam (exam-backup.service) with /etc/exam/api.env: DATABASE_URL (+ DB_SSL_CA) is the connection.
# Off-site copy (optional): OFFSITE_REMOTE must name an rclone `crypt` remote over DigitalOcean Spaces, so nothing
# leaves the box unencrypted (ECMS Pro deploy/ecms-backup.sh rule); the bucket's lifecycle rule expires copies (90 days).
# The uploaded images (FILES_DIR, content-addressed: a name never changes content) are copied there too, never deleted.
# Exit 1 when the dump or a configured off-site copy fails. Never prints the connection string.
set -uo pipefail
BACKUP_ROOT=${BACKUP_ROOT:-/var/backups/exam}
DAILY_KEEP=${DAILY_KEEP:-14}
WEEKLY_KEEP=${WEEKLY_KEEP:-8}
OFFSITE_REMOTE=${OFFSITE_REMOTE:-}
log() { echo "$(date -u +%FT%TZ) $*"; }
: "${DATABASE_URL:?DATABASE_URL is not set (EnvironmentFile=/etc/exam/api.env)}"

CONN=$DATABASE_URL
if [ -n "${DB_SSL_CA:-}" ]; then
  case $CONN in *\?*) CONN="$CONN&" ;; *) CONN="$CONN?" ;; esac
  CONN="${CONN}sslmode=verify-ca&sslrootcert=$DB_SSL_CA"
fi

mkdir -p "$BACKUP_ROOT/daily" "$BACKUP_ROOT/weekly"
DAY=$(date -u +%F)
OUT=$BACKUP_ROOT/daily/exam-$DAY.dump
FAIL=0
if nice -n 19 pg_dump -Fc -Z6 --no-owner -d "$CONN" -f "$OUT.tmp"; then
  mv "$OUT.tmp" "$OUT"
  log "dumped $(du -h "$OUT" | cut -f1) to $OUT"
  # Sunday: also a weekly copy
  [ "$(date -u +%u)" = 7 ] && cp "$OUT" "$BACKUP_ROOT/weekly/exam-$DAY.dump"
else
  rm -f "$OUT.tmp"; log "ERROR: pg_dump failed"; FAIL=1
fi

# retention: the newest N files of each kind (names sort by date)
ls -1 "$BACKUP_ROOT"/daily/exam-*.dump 2>/dev/null | sort -r | tail -n +$((DAILY_KEEP + 1)) | xargs -r rm -f
ls -1 "$BACKUP_ROOT"/weekly/exam-*.dump 2>/dev/null | sort -r | tail -n +$((WEEKLY_KEEP + 1)) | xargs -r rm -f

if [ -n "$OFFSITE_REMOTE" ] && [ -f "$OUT" ]; then
  RTYPE=$(rclone listremotes --long 2>/dev/null | awk -v n="${OFFSITE_REMOTE%%:*}:" '$1 == n { print $2 }')
  if [ "$RTYPE" != crypt ]; then
    log "ERROR: offsite: '${OFFSITE_REMOTE%%:*}' is not an rclone crypt remote (type '${RTYPE:-none}'); nothing copied"; FAIL=1
  elif nice -n 19 rclone copy --log-level NOTICE "$OUT" "${OFFSITE_REMOTE%/}/db/daily/"; then
    log "offsite: copied"
  else
    log "ERROR: offsite copy failed"; FAIL=1
  fi
  if [ "$RTYPE" = crypt ] && [ -d "${FILES_DIR:-}" ]; then
    if nice -n 19 rclone copy --log-level NOTICE "$FILES_DIR" "${OFFSITE_REMOTE%/}/files/"; then log "offsite: files copied"
    else log "ERROR: offsite files copy failed"; FAIL=1; fi
  fi
fi
exit $FAIL
