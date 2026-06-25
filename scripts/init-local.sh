#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "Switchyard init starting..."

if [ -f "$ROOT/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT/.env"
  set +a
fi

mkdir -p "$ROOT/caddy/config" "$ROOT/caddy/data"
if [ -d "$ROOT/caddy/Caddyfile" ]; then
  echo "caddy/Caddyfile is a directory. Remove it and rerun."
  exit 1
fi
if [ ! -f "$ROOT/caddy/Caddyfile" ]; then
  if [ -f "$ROOT/caddy/Caddyfile.template" ]; then
    echo "Creating caddy/Caddyfile from caddy/Caddyfile.template"
    cp "$ROOT/caddy/Caddyfile.template" "$ROOT/caddy/Caddyfile"
  else
    echo "caddy/Caddyfile is missing and caddy/Caddyfile.template was not found."
    exit 1
  fi
fi

approve_builds_if_interactive() {
  if [ -t 0 ]; then
    pnpm approve-builds || true
  else
    echo "Non-interactive shell: skipping 'pnpm approve-builds'"
  fi
}

has_better_sqlite3_native() {
  find node_modules/.pnpm -path "*/better-sqlite3/build/Release/better_sqlite3.node" -print -quit 2>/dev/null | grep -q .
}

echo "Installing backend dependencies"
cd "$ROOT/backend"
pnpm install
approve_builds_if_interactive
export CONSOLE_TARGET_ORIGIN="${CONSOLE_TARGET_ORIGIN_LOCAL:-http://host.docker.internal:4200}"
export CADDY_ADMIN_URL="${CADDY_ADMIN_URL_LOCAL:-http://localhost:2019}"
export ROUTER_TARGET_HOST="${ROUTER_TARGET_HOST_LOCAL:-http://localhost}"
export DATABASE_URL="${DATABASE_URL_LOCAL:-file:./switchyard.db}"
export HEALTH_USE_CONTAINER_TARGETS=false

NETWORK_NAME="${DOCKER_NETWORK:-switchyard-net}"

if command -v docker >/dev/null 2>&1; then
  if ! docker network inspect "$NETWORK_NAME" >/dev/null 2>&1; then
    echo "Creating Docker network $NETWORK_NAME"
    docker network create "$NETWORK_NAME"
  else
    echo "Docker network $NETWORK_NAME already exists"
  fi
else
  echo "Docker CLI not found; skipping network creation"
fi
echo "Rebuilding backend native/tooling dependencies"
pnpm rebuild better-sqlite3 @prisma/engines prisma
echo "Regenerating Prisma client"
pnpm exec prisma generate
if ! has_better_sqlite3_native; then
  echo "better-sqlite3 native binding missing; forcing backend reinstall/rebuild"
  pnpm install --force
  pnpm rebuild better-sqlite3 @prisma/engines prisma
  pnpm exec prisma generate
fi

if command -v docker >/dev/null 2>&1; then
  echo "Starting caddy service from docker-compose.yml"
  docker compose -f "$ROOT/docker-compose.yml" up -d caddy
else
  echo "Docker CLI not found; skipping caddy startup"
fi

echo "Running backend bootstrap"
pnpm run bootstrap

echo "Installing frontend dependencies"
cd "$ROOT/frontend"
pnpm install
approve_builds_if_interactive

echo "Installing sample app dependencies"
cd "$ROOT/sample-app"
pnpm install
approve_builds_if_interactive

if command -v docker >/dev/null 2>&1; then
  echo "Building sample app image (switchyard-sample:latest)"
  docker build -t switchyard-sample .
else
  echo "Docker CLI not found; skipping sample image build"
fi

cd "$ROOT"
echo "Init complete. Start docker compose or individual processes when ready."
echo "Open the console and complete first-run setup to create the initial admin account."
