#!/usr/bin/env bash
set -euo pipefail

docker-entrypoint.sh mongod --replSet rs0 --bind_ip_all &
MONGOD_PID=$!

cleanup() {
  kill -TERM "${MONGOD_PID}" 2>/dev/null || true
  wait "${MONGOD_PID}" || true
}
trap cleanup TERM INT

echo "[mongo-init] Waiting for local mongod to accept connections..."
for _ in $(seq 1 60); do
  if mongosh --host 127.0.0.1:27017 --quiet --eval "db.adminCommand('ping').ok" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

echo "[mongo-init] Running idempotent replica set initialization..."
mongosh --host 127.0.0.1:27017 --quiet /scripts/init-rs.js

wait "${MONGOD_PID}"
