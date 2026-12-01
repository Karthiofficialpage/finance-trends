#!/usr/bin/env bash
# One entry point to install and run Trend locally.
#
#   ./dev.sh              install what's missing, prepare data, start API + web
#   ./dev.sh setup        install backend + frontend dependencies and env files
#   ./dev.sh data         convert CSVs in backend/data/raw/ to Parquet
#   ./dev.sh fetch FROM TO  download 1-minute NIFTY bars from Yahoo (last ~30 days only)
#   ./dev.sh sync           append new bars from Yahoo to the source CSV (same as the Data page)
#   ./dev.sh start        start API (:8000) and web (:3000); Ctrl-C stops both
#   ./dev.sh check        lint, type-check and test everything
#
# Ports: API_PORT=8100 WEB_PORT=3100 ./dev.sh start
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND="$ROOT/backend"
FRONTEND="$ROOT/frontend"
API_PORT="${API_PORT:-8000}"
WEB_PORT="${WEB_PORT:-3000}"

bold() { printf '\033[1m%s\033[0m\n' "$*"; }
info() { printf '  %s\n' "$*"; }
fail() { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }

require_tools() {
  command -v uv >/dev/null 2>&1 || fail "uv is not installed. Install it: https://docs.astral.sh/uv/getting-started/installation/"
  command -v node >/dev/null 2>&1 || fail "Node.js is not installed. Install Node $(cat "$FRONTEND/.nvmrc") or newer: https://nodejs.org"
  local major
  major="$(node -p 'process.versions.node.split(".")[0]')"
  [ "$major" -ge 20 ] || fail "Node $major is too old; need 20.9 or newer."
}

setup() {
  bold "Setup"
  require_tools
  info "backend: uv sync"
  (cd "$BACKEND" && uv sync --locked --quiet)
  if [ ! -d "$FRONTEND/node_modules" ] || [ "$FRONTEND/package-lock.json" -nt "$FRONTEND/node_modules/.package-lock.json" ]; then
    info "frontend: npm ci"
    (cd "$FRONTEND" && npm ci --no-audit --no-fund --loglevel=error)
  else
    info "frontend: dependencies up to date"
  fi
  [ -f "$BACKEND/.env" ] || { cp "$BACKEND/.env.example" "$BACKEND/.env"; info "created backend/.env"; }
  [ -f "$FRONTEND/.env.local" ] || { cp "$FRONTEND/.env.example" "$FRONTEND/.env.local"; info "created frontend/.env.local"; }
}

data() {
  bold "Data"
  (cd "$BACKEND" && uv run --quiet python -m scripts.prepare_data) | sed 's/^/  /'
  if ! ls "$BACKEND"/data/nifty_1m_*.parquet >/dev/null 2>&1; then
    info "No market data yet: put a CSV in backend/data/raw/ (see its README). The app will start anyway."
  fi
}

fetch() {
  [ $# -eq 2 ] || fail "usage: ./dev.sh fetch FROM TO   (e.g. 2026-11-01 2026-11-28)"
  bold "Fetch $1 → $2 from Yahoo"
  (cd "$BACKEND" && uv run --quiet --extra live python scripts/fetch_yahoo_1m.py "$1" "$2") | sed 's/^/  /'
}

sync_data() {
  bold "Sync source CSV from Yahoo"
  (cd "$BACKEND" && uv run --quiet python -m scripts.sync_data "$@") | sed 's/^/  /'
}

port_free() { ! lsof -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

# stop a process and everything it started (uv -> python, npx -> node, sed ...)
kill_tree() {
  local child
  for child in $(pgrep -P "$1" 2>/dev/null); do kill_tree "$child"; done
  kill "$1" 2>/dev/null || true
}

start() {
  bold "Start"
  port_free "$API_PORT" || fail "port $API_PORT is busy (set API_PORT=...)"
  port_free "$WEB_PORT" || fail "port $WEB_PORT is busy (set WEB_PORT=...)"

  # on Ctrl-C, or when either server exits, stop everything this script started
  local api_pid="" web_pid=""
  trap 'exit 0' INT TERM
  trap 'for p in $api_pid $web_pid; do kill_tree "$p"; done' EXIT

  (cd "$BACKEND" && APP_LOG_FORMAT=text APP_CORS_ORIGINS="[\"http://localhost:$WEB_PORT\"]" \
    uv run --quiet uvicorn app.main:app --reload --port "$API_PORT" 2>&1 | sed -u 's/^/[api] /') &
  api_pid=$!
  (cd "$FRONTEND" && LOG_FORMAT=text API_URL="http://localhost:$API_PORT" \
    npx next dev --port "$WEB_PORT" 2>&1 | sed -u 's/^/[web] /') &
  web_pid=$!

  for _ in $(seq 1 60); do
    curl -sf "http://localhost:$API_PORT/api/v1/health" >/dev/null 2>&1 && break
    sleep 0.5
  done
  bold "Ready"
  info "App:      http://localhost:$WEB_PORT/strategy"
  info "Rules:    http://localhost:$WEB_PORT/rules"
  info "API docs: http://localhost:$API_PORT/docs"
  info "Ctrl-C to stop"
  # if either server exits, stop the other one too
  while kill -0 "$api_pid" 2>/dev/null && kill -0 "$web_pid" 2>/dev/null; do sleep 1; done
  kill -0 "$api_pid" 2>/dev/null || printf '\033[31mAPI server stopped; shutting down.\033[0m\n' >&2
  kill -0 "$web_pid" 2>/dev/null || printf '\033[31mWeb server stopped; shutting down.\033[0m\n' >&2
  exit 1
}

check() {
  bold "Backend"
  (cd "$BACKEND" && uv run ruff check . && uv run ruff format --check . && uv run mypy app && uv run pytest -q)
  bold "Frontend"
  (cd "$FRONTEND" && npm run lint && npm run typecheck)
}

cmd="${1:-all}"
shift || true
case "$cmd" in
  all) setup; data; start ;;
  setup) setup ;;
  data) data ;;
  fetch) fetch "$@" ;;
  sync) sync_data "$@" ;;
  start) start ;;
  check) check ;;
  -h|--help|help) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) fail "unknown command '$cmd' (try ./dev.sh help)" ;;
esac
