#!/bin/sh
set -eu

MINIO_ALIAS="local"
MINIO_URL="http://127.0.0.1:9000"
BUCKET="${S3_BUCKET:-house-docs}"

echo "[minio-init] Configuring alias..."
mc --config-dir /tmp/.mc alias set "${MINIO_ALIAS}" "${MINIO_URL}" "${S3_ACCESS_KEY:-minioadmin}" "${S3_SECRET_KEY:-minioadmin123}"

echo "[minio-init] Ensuring private bucket '${BUCKET}' exists..."
mc --config-dir /tmp/.mc mb --ignore-existing "${MINIO_ALIAS}/${BUCKET}"

echo "[minio-init] Enforcing private anonymous policy (none)..."
mc --config-dir /tmp/.mc anonymous set none "${MINIO_ALIAS}/${BUCKET}"

echo "[minio-init] Configuring CORS for dev/preview origins (GET, PUT, HEAD, POST)..."
if mc --config-dir /tmp/.mc cors set "${MINIO_ALIAS}/${BUCKET}" /scripts/cors.xml 2>/dev/null; then
  mc --config-dir /tmp/.mc cors get "${MINIO_ALIAS}/${BUCKET}"
else
  mc --config-dir /tmp/.mc admin config set "${MINIO_ALIAS}" api cors_allow_origin="http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173" >/dev/null || true
  mc --config-dir /tmp/.mc admin config get "${MINIO_ALIAS}" api
fi

echo "[minio-init] Done."
