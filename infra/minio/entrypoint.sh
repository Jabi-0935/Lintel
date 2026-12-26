#!/bin/sh
set -eu

minio server /data --console-address ":9001" &
MINIO_PID=$!

cleanup() {
  kill -TERM "${MINIO_PID}" 2>/dev/null || true
  wait "${MINIO_PID}" || true
}
trap cleanup TERM INT

echo "[minio-init] Waiting for MinIO server to become ready..."
i=0
while [ "$i" -lt 60 ]; do
  if mc --config-dir /tmp/.mc ready local >/dev/null 2>&1; then
    break
  fi
  i=$((i + 1))
  sleep 1
done

/scripts/init-minio.sh

wait "${MINIO_PID}"
