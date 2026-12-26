#!/usr/bin/env bash
set -euo pipefail

# Decrypt and restore a MongoDB backup created by infra/scripts/backup.sh.
# Usage:
#   BACKUP_ENCRYPTION_KEY=... ./infra/scripts/restore.sh <path/to/archive.dump.gz.enc> [--yes] [--dry-run] [--target-db <db>]
#
# Optional env:
#   MONGODB_URI            Target MongoDB URI (if unset, restores into local Docker mongo container)
#   MONGODB_DB             Default source/target DB name (default: house)
#   COMPOSE_FILE           Docker Compose path (default: infra/docker-compose.yml)

if [ $# -lt 1 ]; then
  echo "Usage: $0 <archive.dump.gz.enc> [--yes] [--dry-run] [--target-db <name>]" >&2
  exit 1
fi

ARCHIVE_PATH="$1"
shift

CONFIRM="0"
DRY_RUN="0"
TARGET_DB="${MONGODB_DB:-house}"
SOURCE_DB="${MONGODB_DB:-house}"
COMPOSE_FILE="${COMPOSE_FILE:-infra/docker-compose.yml}"

while [ $# -gt 0 ]; do
  case "$1" in
    --yes)
      CONFIRM="1"
      shift
      ;;
    --dry-run)
      DRY_RUN="1"
      shift
      ;;
    --target-db)
      TARGET_DB="$2"
      shift 2
      ;;
    --source-db)
      SOURCE_DB="$2"
      shift 2
      ;;
    *)
      echo "[restore] Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

BACKUP_ENCRYPTION_KEY="${BACKUP_ENCRYPTION_KEY:-}"
if [ -z "${BACKUP_ENCRYPTION_KEY}" ]; then
  echo "[restore] ERROR: BACKUP_ENCRYPTION_KEY must be set." >&2
  exit 1
fi

if [ ! -f "${ARCHIVE_PATH}" ]; then
  echo "[restore] ERROR: Archive not found: ${ARCHIVE_PATH}" >&2
  exit 1
fi

TMP_GZ="$(mktemp /tmp/house-restore-XXXXXX.dump.gz)"
cleanup() {
  rm -f "${TMP_GZ}"
}
trap cleanup EXIT

echo "[restore] Decrypting ${ARCHIVE_PATH}..."
export BACKUP_ENCRYPTION_KEY
openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 \
  -in "${ARCHIVE_PATH}" \
  -out "${TMP_GZ}" \
  -pass env:BACKUP_ENCRYPTION_KEY

echo "[restore] Verifying gzip archive integrity..."
gzip -t "${TMP_GZ}"

if [ "${DRY_RUN}" = "1" ]; then
  echo "[restore] Dry-run verified: archive decrypted and gzip integrity check passed."
  exit 0
fi

if [ "${CONFIRM}" != "1" ]; then
  echo "[restore] Refusing destructive --drop restore into '${TARGET_DB}' without --yes flag." >&2
  exit 1
fi

echo "[restore] Restoring into database '${TARGET_DB}'..."
NS_ARGS=()
if [ "${TARGET_DB}" != "${SOURCE_DB}" ]; then
  NS_ARGS=(--nsFrom "${SOURCE_DB}.*" --nsTo "${TARGET_DB}.*")
fi

if [ -n "${MONGODB_URI:-}" ]; then
  if ! command -v mongorestore >/dev/null 2>&1; then
    echo "[restore] ERROR: mongorestore not found in PATH." >&2
    exit 1
  fi
  mongorestore --uri="${MONGODB_URI}" --archive="${TMP_GZ}" --gzip --drop "${NS_ARGS[@]}"
else
  docker compose -f "${COMPOSE_FILE}" exec -T mongo \
    mongorestore --archive --gzip --drop "${NS_ARGS[@]}" < "${TMP_GZ}"
fi

echo "[restore] Restore complete for '${TARGET_DB}'."
