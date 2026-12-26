#!/usr/bin/env bash
set -euo pipefail

# Encrypted MongoDB backup script for House v1.
# Works with:
#   1) Remote/Atlas URI: MONGODB_URI="mongodb+srv://..." ./infra/scripts/backup.sh
#   2) Local Docker Compose mongo container (default when MONGODB_URI is unset)
#
# Required env:
#   BACKUP_ENCRYPTION_KEY  Passphrase/key for AES-256-CBC (PBKDF2) encryption
# Optional env:
#   MONGODB_URI            MongoDB connection URI (if empty, uses docker compose exec mongo)
#   MONGODB_DB             Database name (default: house)
#   BACKUP_DIR             Output directory (default: ./backups)
#   COMPOSE_FILE           Docker Compose path (default: infra/docker-compose.yml)
#   UPLOAD_R2              Set to "1" to upload encrypted archive to Cloudflare R2 via awscli
#   BACKUP_R2_BUCKET       R2 bucket name for backups
#   BACKUP_R2_ENDPOINT     R2 S3 endpoint URL (https://<account_id>.r2.cloudflarestorage.com)
#   RETENTION_DAYS         Local retention days (default: 14)

BACKUP_ENCRYPTION_KEY="${BACKUP_ENCRYPTION_KEY:-}"
if [ -z "${BACKUP_ENCRYPTION_KEY}" ]; then
  echo "[backup] ERROR: BACKUP_ENCRYPTION_KEY must be set." >&2
  exit 1
fi

MONGODB_DB="${MONGODB_DB:-house}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
COMPOSE_FILE="${COMPOSE_FILE:-infra/docker-compose.yml}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/house-${MONGODB_DB}-${TIMESTAMP}.dump.gz.enc"
TMP_RAW="${OUT_FILE}.tmp.gz"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

cleanup() {
  rm -f "${TMP_RAW}"
}
trap cleanup EXIT

echo "[backup] Starting mongodump for database '${MONGODB_DB}' at ${TIMESTAMP}..."

if [ -n "${MONGODB_URI:-}" ]; then
  if ! command -v mongodump >/dev/null 2>&1; then
    echo "[backup] ERROR: mongodump not found in PATH." >&2
    exit 1
  fi
  mongodump --uri="${MONGODB_URI}" --db="${MONGODB_DB}" --archive="${TMP_RAW}" --gzip
else
  docker compose -f "${COMPOSE_FILE}" exec -T mongo \
    mongodump --db="${MONGODB_DB}" --archive --gzip > "${TMP_RAW}"
fi

if [ ! -s "${TMP_RAW}" ]; then
  echo "[backup] ERROR: mongodump produced an empty archive." >&2
  exit 1
fi

gzip -t "${TMP_RAW}"

echo "[backup] Encrypting archive with AES-256-CBC (PBKDF2)..."
export BACKUP_ENCRYPTION_KEY
openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -salt \
  -in "${TMP_RAW}" \
  -out "${OUT_FILE}" \
  -pass env:BACKUP_ENCRYPTION_KEY

chmod 600 "${OUT_FILE}"
rm -f "${TMP_RAW}"

SIZE_BYTES="$(wc -c < "${OUT_FILE}" | tr -d ' ')"
echo "[backup] Created encrypted backup: ${OUT_FILE} (${SIZE_BYTES} bytes)"

if [ "${UPLOAD_R2:-0}" = "1" ]; then
  : "${BACKUP_R2_BUCKET:?BACKUP_R2_BUCKET is required when UPLOAD_R2=1}"
  : "${BACKUP_R2_ENDPOINT:?BACKUP_R2_ENDPOINT is required when UPLOAD_R2=1}"
  if ! command -v aws >/dev/null 2>&1; then
    echo "[backup] ERROR: aws CLI not found for R2 upload." >&2
    exit 1
  fi
  OBJECT_KEY="mongo/$(basename "${OUT_FILE}")"
  echo "[backup] Uploading to s3://${BACKUP_R2_BUCKET}/${OBJECT_KEY}..."
  aws s3 cp "${OUT_FILE}" "s3://${BACKUP_R2_BUCKET}/${OBJECT_KEY}" \
    --endpoint-url "${BACKUP_R2_ENDPOINT}" \
    --region auto
  echo "[backup] Upload complete."
fi

# Prune old local backups
find "${BACKUP_DIR}" -maxdepth 1 -name "house-*.dump.gz.enc" -type f -mtime "+${RETENTION_DAYS}" -delete 2>/dev/null || true

echo "[backup] Done."
