#!/usr/bin/env bash
# Starts a throwaway local PostgreSQL cluster for development and tests.
# It never touches a remote database. Usage: scripts/local-db.sh start|stop|url
set -euo pipefail

PORT="${PISGA_LOCAL_DB_PORT:-54329}"
DATA_DIR="${PISGA_LOCAL_DB_DIR:-${TMPDIR:-/tmp}/pisga2035-pgdata}"
PG_BIN="${PG_BIN:-}"
if [ -z "$PG_BIN" ]; then
  if command -v pg_ctl >/dev/null 2>&1; then
    PG_BIN="$(dirname "$(command -v pg_ctl)")"
  else
    PG_BIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1 || true)"
  fi
fi
if [ -z "$PG_BIN" ] || [ ! -x "$PG_BIN/pg_ctl" ]; then
  echo "PostgreSQL binaries not found. Install PostgreSQL 15+ or set PG_BIN." >&2
  exit 1
fi

# PostgreSQL refuses to run as root; fall back to the postgres system user.
run() {
  if [ "$(id -u)" = "0" ]; then
    su postgres -s /bin/bash -c "$*"
  else
    bash -c "$*"
  fi
}

case "${1:-}" in
  start)
    if [ ! -d "$DATA_DIR" ]; then
      mkdir -p "$DATA_DIR"
      if [ "$(id -u)" = "0" ]; then chown postgres "$DATA_DIR"; fi
      run "'$PG_BIN/initdb' -D '$DATA_DIR' -U postgres --auth=trust -E UTF8 >/dev/null"
    fi
    if ! run "'$PG_BIN/pg_ctl' -D '$DATA_DIR' status" >/dev/null 2>&1; then
      run "'$PG_BIN/pg_ctl' -D '$DATA_DIR' -o '-p $PORT -c listen_addresses=127.0.0.1 -k $DATA_DIR' -l '$DATA_DIR/server.log' -w start >/dev/null"
    fi
    echo "postgres://postgres@127.0.0.1:$PORT/postgres"
    ;;
  stop)
    run "'$PG_BIN/pg_ctl' -D '$DATA_DIR' -m fast stop" || true
    ;;
  url)
    echo "postgres://postgres@127.0.0.1:$PORT/postgres"
    ;;
  *)
    echo "Usage: $0 start|stop|url" >&2
    exit 1
    ;;
esac
