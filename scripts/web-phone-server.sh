#!/usr/bin/env bash
# A private test server for a phone on the same Wi-Fi: the web app, built as the hosted image builds it
# (VITE_CONTRIBUTOR_ONLY=1), served by the real relay on this computer's network address, sign-up open as on Creaton's
# own server (deploy/compose/.env.creaton.example), with the hosted request limits. Nothing leaves the home network.
#
# Its database (creaton_phone) is kept between runs, so the accounts made on the phone stay; RESET=1 starts it empty.
# Over plain http a phone's browser offers no passkeys, so sign up with a recovery key ("Use a recovery key instead").
#
# Needs Postgres on 5432, Redis on 6379 and MinIO on 9000 (`docker compose up -d minio minio-init`), as the real-server
# suite does (scripts/web-social-e2e.sh).
#
# Usage:  scripts/web-phone-server.sh
# Env:    PORT (default 3300), SERVE_HOST (the address the phone opens; default this computer's Wi-Fi address),
#         SKIP_BUILD=1 (reuse the web build and target/debug/buzz-relay), RESET=1, POSTGRES_ADMIN_URL,
#         WEB_DIST (where the web build goes; default target/web-phone)
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"
step() { printf '\033[36m[web-phone]\033[0m %s\n' "$*"; }
fail() { printf '\033[31m[web-phone] %s\033[0m\n' "$*" >&2; exit 1; }

PORT="${PORT:-3300}"
lan_address() { ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}'; }
HOST="${SERVE_HOST:-$(lan_address)}"
[[ -n "$HOST" ]] || fail "I cannot tell this computer's Wi-Fi address: run it again with SERVE_HOST=<the address>"
ADMIN_URL="${POSTGRES_ADMIN_URL:-postgres://buzz:buzz_dev@localhost:5432/postgres}"
DB=creaton_phone
DB_URL="${ADMIN_URL%/*}/$DB"
WEB_DIST="${WEB_DIST:-$REPO_ROOT/target/web-phone}"
COMPOSE_CREATON="$REPO_ROOT/deploy/compose/compose.creaton.yml"
compose_default() { sed -n "s/^ *$1: [$]{$1:-\([^}]*\)}.*$/\1/p" "$COMPOSE_CREATON" | head -1; }
free_port() { python3 -c 'import socket;s=socket.socket();s.bind(("",0));print(s.getsockname()[1]);s.close()'; }

lsof -ti "tcp:$PORT" -sTCP:LISTEN >/dev/null 2>&1 && fail "port $PORT is already in use; set PORT=<another>"
redis-cli -p 6379 ping >/dev/null 2>&1 || fail "Redis is not running on 6379 (redis-server --port 6379)"
curl -fsS -m 2 http://localhost:9000/minio/health/live >/dev/null 2>&1 \
  || fail "MinIO is not running on 9000 (docker compose up -d minio minio-init)"

if [[ -z "${SKIP_BUILD:-}" ]]; then
  step "building the web app as the hosted image does, into $WEB_DIST; and the relay"
  VITE_CONTRIBUTOR_ONLY=1 pnpm -C web exec vite build --outDir "$WEB_DIST" --emptyOutDir >/dev/null 2>&1 \
    || fail "web build failed (run: VITE_CONTRIBUTOR_ONLY=1 pnpm -C web exec vite build)"
  cargo build -q -p buzz-relay || fail "relay build failed"
fi
[[ -x target/debug/buzz-relay ]] || fail "no target/debug/buzz-relay (build it, or unset SKIP_BUILD)"
[[ -f "$WEB_DIST/index.html" ]] || fail "no web build in $WEB_DIST (build it, or unset SKIP_BUILD)"

[[ -n "${RESET:-}" ]] && psql "$ADMIN_URL" -qc "drop database if exists $DB with (force)" >/dev/null
if [[ "$(psql "$ADMIN_URL" -Atc "select 1 from pg_database where datname = '$DB'")" != "1" ]]; then
  step "making the database $DB"
  psql "$ADMIN_URL" -qc "create database $DB" >/dev/null
fi
# The relay's own key, kept with the database so the server stays the same server between runs.
KEY_FILE="$REPO_ROOT/target/web-phone-relay.key"
[[ -s "$KEY_FILE" && -z "${RESET:-}" ]] || { umask 077; openssl rand -hex 32 >"$KEY_FILE"; }

step "the phone opens http://$HOST:$PORT (same Wi-Fi). Ctrl-C stops the server; the accounts stay."
# The community is the address the phone uses, made once the server is up.
( for _ in $(seq 1 60); do
    if curl -fsS -m 2 -H 'Accept: application/nostr+json' "http://localhost:$PORT/" >/dev/null 2>&1; then
      psql "$DB_URL" -qc "insert into communities (host) values ('$HOST:$PORT') on conflict ((lower(host))) do nothing" \
        >/dev/null && step "ready" && exit 0
    fi
    sleep 1
  done; fail "the server did not come up" ) &
exec env DATABASE_URL="$DB_URL" BUZZ_AUTO_MIGRATE=true BUZZ_RELAY_PRIVATE_KEY="$(cat "$KEY_FILE")" \
  BUZZ_BIND_ADDR="0.0.0.0:$PORT" BUZZ_RELAY_URL="ws://$HOST:$PORT" RELAY_URL="ws://$HOST:$PORT" \
  BUZZ_HEALTH_PORT="$(free_port)" BUZZ_METRICS_PORT="$(free_port)" \
  BUZZ_WEB_DIR="$WEB_DIST" BUZZ_WEB_SPA=full BUZZ_MEDIA_BASE_URL="http://$HOST:$PORT/media" \
  BUZZ_REQUIRE_RELAY_MEMBERSHIP=false BUZZ_REQUIRE_AUTH_TOKEN=true BUZZ_ALLOW_NIP_OA_AUTH=true \
  BUZZ_V1_ENABLED="$(compose_default BUZZ_V1_ENABLED)" \
  BUZZ_RATE_LIMIT_HUMAN_WS_EVENTS_PER_SEC="$(compose_default BUZZ_RATE_LIMIT_HUMAN_WS_EVENTS_PER_SEC)" \
  BUZZ_RATE_LIMIT_HUMAN_MESSAGES_PER_MIN="$(compose_default BUZZ_RATE_LIMIT_HUMAN_MESSAGES_PER_MIN)" \
  target/debug/buzz-relay
