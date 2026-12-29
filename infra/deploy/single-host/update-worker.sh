#!/usr/bin/env bash
set -Eeuo pipefail

umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UPDATE_DIR="$SCRIPT_DIR/secrets/update"
REQUEST_FILE="$UPDATE_DIR/request"
STATUS_FILE="$SCRIPT_DIR/secrets/update-state/status.env"
LOCK_FILE="$SCRIPT_DIR/secrets/worker.lock"

write_status() {
  local state="$1"
  local request_id="$2"
  local started_at="$3"
  local finished_at="$4"
  local message="$5"
  local temporary="${STATUS_FILE}.tmp"
  cat >"$temporary" <<EOF
STATE=$state
REQUEST_ID=$request_id
STARTED_AT=$started_at
FINISHED_AT=$finished_at
MESSAGE=$message
EOF
  chown root:1000 "$temporary"
  chmod 0640 "$temporary"
  mv "$temporary" "$STATUS_FILE"
}

if [[ "${EUID}" -ne 0 ]]; then
  printf '%s\n' 'The update worker must run as root.' >&2
  exit 1
fi

install -d -m 0770 -o root -g 1000 "$UPDATE_DIR"
exec 9>"$LOCK_FILE"
flock -n 9 || exit 0

if [[ ! -f "$REQUEST_FILE" || -L "$REQUEST_FILE" ]]; then
  rm -f "$REQUEST_FILE"
  exit 0
fi
REQUEST="$(head -c 160 "$REQUEST_FILE")"
if [[ ! "$REQUEST" =~ ^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\ (update|rollback)\ (sha256:[0-9a-f]{64})$ ]]; then
  rm -f "$REQUEST_FILE"
  write_status failed "" "" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "Invalid update request"
  exit 1
fi
export REQUEST_ID="${BASH_REMATCH[1]}"
ACTION="${BASH_REMATCH[2]}"
export TARGET_DIGEST="${BASH_REMATCH[3]}"
STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
write_status running "$REQUEST_ID" "$STARTED_AT" "" "Update running"
exit_code=0
if bash "$SCRIPT_DIR/deploy.sh" "$ACTION"; then
  result=succeeded
else
  exit_code=$?
  result=failed
fi
FINISHED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
python3 "$SCRIPT_DIR/release_manager.py" record "$ACTION" "$result" "$STARTED_AT" "$FINISHED_AT"
write_status "$result" "$REQUEST_ID" "$STARTED_AT" "$FINISHED_AT" "Update $result"
rm -f "$REQUEST_FILE"
exit "$exit_code"
