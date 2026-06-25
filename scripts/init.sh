#!/usr/bin/env bash
set -euo pipefail

if [[ -z "${BASH_VERSION:-}" ]]; then
  echo "Please run with bash: bash scripts/init.sh"
  exit 1
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

COMPOSE_BIN="${COMPOSE_BIN:-docker compose}"
COMPOSE_FILE_FLAG=()
if [[ -n "${COMPOSE_FILE:-}" ]]; then
  COMPOSE_FILE_FLAG=(-f "$COMPOSE_FILE")
elif [[ -f "docker-compose.yml" ]]; then
  COMPOSE_FILE_FLAG=(-f docker-compose.yml)
fi

compose() {
  ${COMPOSE_BIN} "${COMPOSE_FILE_FLAG[@]}" "$@"
}

echo "Preparing local bind-mount paths"
mkdir -p backend caddy/config caddy/data
if [[ -d backend/switchyard.db ]]; then
  echo "backend/switchyard.db is a directory. Remove it and rerun."
  exit 1
fi
touch backend/switchyard.db

echo "Ensuring Caddy admin endpoint is running"
compose up -d caddy

echo "Running backend bootstrap"
compose run --rm --entrypoint node switchyard dist/scripts/bootstrapSystem.js

if [[ ${#COMPOSE_FILE_FLAG[@]} -gt 0 ]]; then
  echo "Done. Bring the stack online with '${COMPOSE_BIN} ${COMPOSE_FILE_FLAG[*]} up -d'."
else
  echo "Done. Bring the stack online with '${COMPOSE_BIN} up -d'."
fi
echo "After the stack is up, open the console and complete first-run setup to create the initial admin account."
