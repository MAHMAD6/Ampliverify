#!/usr/bin/env bash
# Nightly PostgreSQL backup for AmpliVerify (Super Admin V12 WP6, AT-064).
#
# Dumps the app and auth databases (pg_dump custom format), records a SHA-256
# checksum, optionally copies the dump to S3-compatible object storage
# (e.g. IONOS) and reports each run to the API so Backups & Recovery shows it.
# Old local dumps are pruned after BACKUP_KEEP_DAYS.
#
# Environment (put it in a root-only file such as /etc/ampliverify/backup.env):
#   BACKUP_DIR            default /var/backups/ampliverify
#   BACKUP_DATABASES      default "ampliverify ampliverify_auth"
#   BACKUP_KEEP_DAYS      default 14
#   PGHOST/PGUSER/PGPASSWORD or ~/.pgpass for pg_dump
#   BACKUP_S3_URI         optional, e.g. s3://bucket/postgres (needs the aws CLI)
#   BACKUP_S3_ENDPOINT    optional endpoint URL for S3-compatible storage
#   BACKUP_REPORT_URL     e.g. http://127.0.0.1:4000/api/v1/internal/ops/backups
#   BACKUP_REPORT_SECRET  same value as the API's BACKUP_REPORT_SECRET
#
# Example cron (02:30 UTC daily):
#   30 2 * * * root set -a; . /etc/ampliverify/backup.env; set +a; /opt/ampliverify/scripts/ops/backup.sh >> /var/log/ampliverify-backup.log 2>&1
set -uo pipefail
umask 077

DIR="${BACKUP_DIR:-/var/backups/ampliverify}"
DBS="${BACKUP_DATABASES:-ampliverify ampliverify_auth}"
KEEP="${BACKUP_KEEP_DAYS:-14}"
HOST="$(hostname -s 2>/dev/null || echo unknown)"
mkdir -p "$DIR"

iso() { date -u +%Y-%m-%dT%H:%M:%SZ; }

report() { # kind status started finished size checksum location error
  [ -n "${BACKUP_REPORT_URL:-}" ] && [ -n "${BACKUP_REPORT_SECRET:-}" ] || return 0
  python3 - "$@" <<'PY' | curl -fsS -m 20 -X POST -H 'content-type: application/json' -H "x-backup-secret: ${BACKUP_REPORT_SECRET}" --data-binary @- "$BACKUP_REPORT_URL" >/dev/null || echo "$(iso) report failed for $1"
import json, sys
k, st, s, f, size, sha, loc, err, host = sys.argv[1:10]
print(json.dumps({"kind": k, "status": st, "startedAt": s, "finishedAt": f, "sizeBytes": int(size) if size else None, "checksum": sha or None, "location": loc or None, "error": err[:2000] or None, "host": host}))
PY
}

status=0
for db in $DBS; do
  started="$(iso)"
  file="$DIR/${db}-$(date -u +%Y%m%dT%H%M%SZ).dump"
  err=""
  if pg_dump -Fc --no-owner -f "$file" "$db" 2>"$file.err"; then
    sha="$(sha256sum "$file" | cut -d' ' -f1)"
    size="$(stat -c %s "$file")"
    location="$file"
    if [ -n "${BACKUP_S3_URI:-}" ]; then
      if aws s3 cp ${BACKUP_S3_ENDPOINT:+--endpoint-url "$BACKUP_S3_ENDPOINT"} --only-show-errors "$file" "${BACKUP_S3_URI%/}/$(basename "$file")" 2>"$file.err"; then
        location="${BACKUP_S3_URI%/}/$(basename "$file")"
      else
        err="Upload failed: $(head -c 1500 "$file.err")"
      fi
    fi
    if [ -z "$err" ]; then
      report "postgres-$db" SUCCEEDED "$started" "$(iso)" "$size" "$sha" "$location" "" "$HOST"
      echo "$(iso) $db ok $size bytes $sha"
    else
      report "postgres-$db" FAILED "$started" "$(iso)" "$size" "$sha" "$location" "$err" "$HOST"
      echo "$(iso) $db upload failed"; status=1
    fi
  else
    err="pg_dump failed: $(head -c 1500 "$file.err")"
    rm -f "$file"
    report "postgres-$db" FAILED "$started" "$(iso)" "" "" "" "$err" "$HOST"
    echo "$(iso) $db dump failed"; status=1
  fi
  rm -f "$file.err"
done

find "$DIR" -name '*.dump' -type f -mtime +"$KEEP" -delete
exit $status
