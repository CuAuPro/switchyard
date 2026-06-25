# Switchyard

Switchyard is a blue/green deployment control plane for containerized services.
It combines:
- a backend API (Node.js + Express + Prisma)
- a frontend console (Angular)
- Caddy-based traffic routing across two slots (`slot-a`, `slot-b`)

![Switchyard Dashboard](images/user-interface.jpeg)

## What It Does
- Registers one managed service with two deployment slots.
- Starts/stops slot containers via Docker CLI.
- Routes live traffic to the active slot.
- Exposes a stable public host and per-slot hosts.
- Streams runtime updates to the UI over WebSockets.

## Routing Model
For a service named `sample-api` and domain `switchyard.localhost`:
- `sample-api.switchyard.localhost` -> active slot
- `slot-a-sample-api.switchyard.localhost` -> Slot A
- `slot-b-sample-api.switchyard.localhost` -> Slot B
- `staging-sample-api.switchyard.localhost` -> non-active slot

## Quick Start (Prebuilt Images)
Use this path when you want to run Switchyard without local Node builds. Production compose runs a single `switchyard` application container plus Caddy.

1. Create a workspace and pull deployment artifacts.
```bash
mkdir switchyard && cd switchyard
curl -LO https://raw.githubusercontent.com/CuAuPro/switchyard/master/docker-compose.yml
curl -LO https://raw.githubusercontent.com/CuAuPro/switchyard/master/.env.example
mkdir -p scripts caddy
curl -L https://raw.githubusercontent.com/CuAuPro/switchyard/master/scripts/init.sh -o scripts/init.sh
curl -L https://raw.githubusercontent.com/CuAuPro/switchyard/master/caddy/Caddyfile.template -o caddy/Caddyfile.template
chmod +x scripts/init.sh
cp .env.example .env
cp caddy/Caddyfile.template caddy/Caddyfile
```

2. Prepare env file.
```bash
cp .env.example .env
# edit .env values for your environment (JWT_SECRET, ROUTER_DOMAIN, image tag, etc.)
# edit caddy/Caddyfile if you want custom TLS cert paths
# Optional for generated routes: set CADDY_TLS_CERT_FILE and CADDY_TLS_KEY_FILE in .env
```

`caddy/Caddyfile` is local-only (gitignored). Commit shared defaults in `caddy/Caddyfile.template`.

3. Initialize database + router.
```bash
# Linux/macOS
./scripts/init.sh

# Windows PowerShell
powershell -ExecutionPolicy Bypass -File .\scripts\init.ps1
```

4. Start stack.
```bash
docker compose up -d
```

5. Open console.
- Production compose default: `http://console.switchyard.localhost:9000`
- Complete the first-run setup screen to create the initial admin account.

## Local Development
For full local development (build/test/edit backend + frontend), use:

```bash
./scripts/init-local.sh
```

On Windows PowerShell, use:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\init-local.ps1
```

This script installs dependencies, uses the single root `.env`, temporarily overrides the backend runtime to target local host services, starts the shared Caddy service from `docker-compose.yml`, and syncs the generated router config through bootstrap.

For host-local backend development with the single root `.env`, set these `*_LOCAL` values:

```env
DATABASE_URL_LOCAL=file:./switchyard.db
CONSOLE_TARGET_ORIGIN_LOCAL=http://host.docker.internal:4200
CADDY_ADMIN_URL_LOCAL=http://localhost:2019
ROUTER_TARGET_HOST_LOCAL=http://localhost
```

For local Docker-based testing where Caddy and the managed app both run in containers, these values are a good starting point in root `.env`:

```env
CONSOLE_TARGET_ORIGIN=http://frontend:80
CADDY_ADMIN_URL=http://caddy:2019
ROUTER_TARGET_HOST=http://host.docker.internal
```

For prebuilt production images, run `scripts/init.sh` first; it runs the backend bootstrap step before the stack comes up.

## Compose Files
- `docker-compose.yml`
  - Uses one prebuilt `switchyard` image that serves both API and console UI
  - Exposes Caddy on `9000` (HTTP), `443` (HTTPS), `2019` (admin)

## Build and Publish Images
```bash
# combined production app image
docker build -t cuaupro/switchyard:latest .

# optional sample app
docker build -t cuaupro/switchyard-sample:latest ./sample-app
```

Push:
```bash
docker push cuaupro/switchyard:latest
```

Set `SWITCHYARD_IMAGE` in `.env`, then restart compose.

## Troubleshooting
- If Caddy routes are stale, check that `CADDY_ADMIN_URL` is reachable from the backend runtime and rerun `cd backend && pnpm run bootstrap`.
- If container start/stop fails inside Docker, verify `/var/run/docker.sock:/app/var/run/docker.sock` is not required; Switchyard expects the socket mounted at `/var/run/docker.sock`.
- If compose-mode app start fails immediately, confirm the Docker Compose v2 plugin is installed on the host with `docker compose version`.
- If Prisma migration/bootstrap fails in the production image, rerun `docker compose run --rm --entrypoint node switchyard dist/scripts/bootstrapSystem.js` and inspect the backend logs.

## Project Docs
- Backend internals and API details: `backend/README.md`
- Frontend architecture and workflows: `frontend/README.md`
