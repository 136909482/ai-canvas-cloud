#!/usr/bin/env bash
set -Eeuo pipefail

umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE="$SCRIPT_DIR/docker-compose.yml"
SECRETS_DIR="$SCRIPT_DIR/secrets"
RUNTIME_DIR="$SECRETS_DIR/runtime"
RELEASE_ENV="$SECRETS_DIR/release.env"
BACKUP_DIR="$SCRIPT_DIR/backups"
STATE_FILE="$SECRETS_DIR/release-state.env"

fail() {
  printf '%s\n' 'Deployment stopped. Database migrations are never rolled back automatically.' >&2
  printf '%s\n' 'Use the backup recorded below and apply a forward fix before retrying an incompatible release.' >&2
}
trap fail ERR

if [[ ! -f "$RELEASE_ENV" ]]; then
  printf 'Missing %s. Run setup.sh first.\n' "$RELEASE_ENV" >&2
  exit 1
fi

require_command() {
  command -v "$1" >/dev/null 2>&1 || {
    printf 'Missing required command: %s\n' "$1" >&2
    exit 1
  }
}

read_env() {
  local key="$1"
  awk -v key="$key" 'index($0, key "=") == 1 { print substr($0, length(key) + 2); exit }' "$RELEASE_ENV"
}

set_env() {
  local key="$1"
  local value="$2"
  local temporary="${RELEASE_ENV}.tmp"
  awk -v key="$key" -v value="$value" '
    BEGIN { found = 0 }
    index($0, key "=") == 1 { print key "=" value; found = 1; next }
    { print }
    END { if (!found) print key "=" value }
  ' "$RELEASE_ENV" >"$temporary"
  chmod 600 "$temporary"
  mv "$temporary" "$RELEASE_ENV"
}

compose() {
  docker compose --env-file "$RELEASE_ENV" -f "$COMPOSE_FILE" "$@"
}

wait_for_live() {
  local service="$1"
  local port="$2"
  local attempt
  for attempt in $(seq 1 30); do
    if compose exec -T "$service" node -e "fetch('http://127.0.0.1:${port}/health/live').then(response => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"; then
      return 0
    fi
    sleep 2
  done
  printf '%s service did not start.\n' "$service" >&2
  return 1
}

require_command docker
require_command awk
require_command grep
require_command openssl
docker compose version >/dev/null

if [[ "${EUID}" -ne 0 ]]; then
  printf '%s\n' 'Run this script as root (for example: sudo bash deploy.sh).' >&2
  exit 1
fi

mkdir -p "$RUNTIME_DIR" "$BACKUP_DIR"
chmod 700 "$SECRETS_DIR" "$RUNTIME_DIR" "$BACKUP_DIR"
require_command python3
require_command flock
ACTION="${1:-update}"
if [[ "$ACTION" != apply ]]; then
  exec 8>"$SECRETS_DIR/deploy.lock"
  flock -w 180 8
  python3 -c "import sys; sys.exit(sys.version_info < (3, 8))"
  if [[ ( "$ACTION" == update || "$ACTION" == full ) && -z "${REQUEST_ID:-}" ]]; then
    bash "$SCRIPT_DIR/install-update-service.sh"
  fi
  export WEB_PUBLIC_URL="$(read_env WEB_PUBLIC_URL)"
  export ADMIN_WEB_PUBLIC_URL="$(read_env ADMIN_WEB_PUBLIC_URL)"
  if [[ "$ACTION" == rollback ]]; then
    python3 "$SCRIPT_DIR/release_manager.py" rollback "" ""
    exit
  fi
  if [[ "$ACTION" != update && "$ACTION" != preview && "$ACTION" != full ]]; then exit 1; fi
  if (( $(df -Pk "$SCRIPT_DIR" | awk 'NR==2 {print $4}') < 262144 )); then
    printf '%s\n' 'Less than 256 MiB available in deployment directory.' >&2
    exit 1
  fi

  APP_IMAGE_SOURCE="$(read_env APP_IMAGE_SOURCE)"
  APP_IMAGE_SOURCE="${APP_IMAGE_SOURCE:-registry}"
  if [[ "$ACTION" == preview && "$APP_IMAGE_SOURCE" != registry ]]; then exit 0; fi
  if [[ "$APP_IMAGE_SOURCE" == "archive" ]]; then
    APP_IMAGE_ARCHIVE="$(read_env APP_IMAGE_ARCHIVE)"
    APP_LOCAL_IMAGE="$(read_env APP_LOCAL_IMAGE)"
    if [[ -z "$APP_IMAGE_ARCHIVE" || ! "$APP_IMAGE_ARCHIVE" =~ ^[A-Za-z0-9._-]+$ ]]; then
      printf '%s\n' 'APP_IMAGE_ARCHIVE is missing or invalid in release.env.' >&2
      exit 1
    fi
    if [[ -z "$APP_LOCAL_IMAGE" || ! "$APP_LOCAL_IMAGE" =~ ^[A-Za-z0-9./:_-]+$ ]]; then
      printf '%s\n' 'APP_LOCAL_IMAGE is missing or invalid in release.env.' >&2
      exit 1
    fi
    ARCHIVE_FILE="$SCRIPT_DIR/$APP_IMAGE_ARCHIVE"
    if [[ ! -f "$ARCHIVE_FILE" ]]; then
      printf 'Missing local image archive: %s\n' "$ARCHIVE_FILE" >&2
      exit 1
    fi
    printf 'Loading offline images from %s ...\n' "$ARCHIVE_FILE"
    docker load --input "$ARCHIVE_FILE"
    IMAGE_PLATFORM="$(docker image inspect "$APP_LOCAL_IMAGE" --format '{{.Os}}/{{.Architecture}}')"
    if [[ "$IMAGE_PLATFORM" != "linux/amd64" ]]; then
      printf 'Expected a linux/amd64 image, received %s.\n' "$IMAGE_PLATFORM" >&2
      exit 1
    fi
    IMAGE_ID="$(docker image inspect "$APP_LOCAL_IMAGE" --format '{{.Id}}')"
    IMAGE_ID_HEX="${IMAGE_ID#sha256:}"
    APP_IMAGE="ai-canvas-cloud-single-host:local-${IMAGE_ID_HEX:0:12}"
    docker image tag "$APP_LOCAL_IMAGE" "$APP_IMAGE"
  elif [[ "$APP_IMAGE_SOURCE" == "registry" ]]; then
    APP_REPOSITORY="$(read_env APP_REPOSITORY)"
    if [[ -z "$APP_REPOSITORY" ]]; then
      printf '%s\n' 'APP_REPOSITORY is missing from release.env.' >&2
      exit 1
    fi
    printf 'Pulling %s:stable ...\n' "$APP_REPOSITORY"
    if ! docker pull "${APP_REPOSITORY}:stable"; then
      printf '%s\n' 'Could not pull the application image. Confirm this server is logged in to the configured registry, then retry.' >&2
      exit 1
    fi
    APP_IMAGE="$(docker image inspect "${APP_REPOSITORY}:stable" --format '{{range .RepoDigests}}{{println .}}{{end}}' | grep -F "${APP_REPOSITORY}@sha256:" | head -n 1)"
    if [[ -z "$APP_IMAGE" ]]; then
      printf '%s\n' 'Could not resolve an immutable image digest for stable.' >&2
      exit 1
    fi
  else
    printf 'Unsupported APP_IMAGE_SOURCE: %s\n' "$APP_IMAGE_SOURCE" >&2
    exit 1
  fi
  if [[ "$APP_IMAGE_SOURCE" == archive ]]; then ACTION=archive; fi
  DIGEST="${APP_IMAGE##*@}"
  if [[ -n "${TARGET_DIGEST:-}" && "$TARGET_DIGEST" != "$DIGEST" ]]; then
    printf '%s\n' 'Release changed since approval. Refresh and retry.' >&2
    exit 1
  fi
  python3 "$SCRIPT_DIR/release_manager.py" "$ACTION" "$APP_IMAGE" "$DIGEST"
  exit
fi

# apply runs only inside release_manager.py while holding the inherited host lock.
[[ -e /proc/$$/fd/8 ]] || exit 1
APP_IMAGE="$2"
ASSET_MAINTENANCE_TOKEN="$(read_env ASSET_MAINTENANCE_TOKEN)"
if [[ -z "$ASSET_MAINTENANCE_TOKEN" ]]; then
  ASSET_MAINTENANCE_TOKEN="$(openssl rand -hex 32)"
  set_env ASSET_MAINTENANCE_TOKEN "$ASSET_MAINTENANCE_TOKEN"
fi

set_env APP_IMAGE "$APP_IMAGE"

printf '%s\n' 'Starting PostgreSQL and Redis, then waiting for them to become healthy ...'
compose up -d --wait --wait-timeout 180 postgres redis

POSTGRES_USER="$(read_env POSTGRES_USER)"
POSTGRES_DB="$(read_env POSTGRES_DB)"
BACKUP_FILE="$BACKUP_DIR/ai-canvas-cloud-$(date -u +%Y%m%d-%H%M%S).dump"
printf 'Creating database backup %s ...\n' "$BACKUP_FILE"
DATABASE_BYTES="$(compose exec -T postgres psql -XAt -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c 'SELECT pg_database_size(current_database())')"
[[ "$DATABASE_BYTES" =~ ^[0-9]+$ ]]
if (( $(df -Pk "$BACKUP_DIR" | awk 'NR==2 {print $4}') < DATABASE_BYTES / 1024 + 262144 )); then
  printf '%s\n' 'Insufficient space for the database backup.' >&2
  exit 1
fi
compose exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc >"$BACKUP_FILE.partial"
test -s "$BACKUP_FILE.partial"
compose exec -T postgres pg_restore --list <"$BACKUP_FILE.partial" >/dev/null
mv "$BACKUP_FILE.partial" "$BACKUP_FILE"
chmod 600 "$BACKUP_FILE"

compose --profile release run --rm release node scripts/check-deployment-config.mjs
compose --profile release run --rm release node scripts/apply-migrations.mjs
compose --profile release run --rm release node scripts/provision-database-roles.mjs
compose --profile release run --rm release node scripts/render-single-host-runtime-env.mjs
compose --profile release run --rm release node scripts/check-admin-role-isolation.mjs
compose up -d --no-deps --force-recreate public admin

wait_for_live public 8080
wait_for_live admin 8081

cat >"$STATE_FILE" <<EOF
APP_IMAGE=${APP_IMAGE}
DEPLOYED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
DATABASE_BACKUP=${BACKUP_FILE}
EOF
chmod 600 "$STATE_FILE"
printf '%s\n' 'Deployment completed. Public and Admin services are running. Configure OSS in Admin to make all dependencies ready.'
