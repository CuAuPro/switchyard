# Switchyard

Switchyard is a blue/green deployment control plane for containerized services.
It combines:
- a backend API (Node.js, Express, and SQLite)
- a frontend console (Angular)
- Caddy-based traffic routing across two slots (`slot-a`, `slot-b`)

![Switchyard app overview showing production and staging slots, deployment controls, and CPU, memory, network, and disk trends with scales and a sample cursor](images/user-interface.jpeg)

*App overview with sample resource history.*

## What It Does
- Creates apps from a Docker image or Compose file and deploys a release to preview.
- Promotes a preview release after Caddy confirms the traffic switch. Keeps the previous release available for rollback.
- Starts/stops slot containers via Docker CLI.
- Routes live traffic to the active slot.
- Exposes a stable public host and per-slot hosts.
- Streams runtime updates to the UI over WebSockets.

Each app's overview shows CPU, RAM, network, and disk trends for the last 30 minutes. The backend collects samples every 10 seconds, including when nobody is signed in, and stores them in SQLite. All browser sessions read the same history, which survives backend restarts. Samples older than 30 minutes are automatically removed; backend downtime appears as gaps in the charts.

## Routing Model
For a service named `sample-api` and domain `localhost`:
- `sample-api.localhost` -> active slot
- `slot-a-sample-api.localhost` -> Slot A
- `slot-b-sample-api.localhost` -> Slot B
- `staging-sample-api.localhost` -> non-active slot

## Quick Start (Prebuilt Images)
Use this path when you want to run Switchyard without local Node builds. Production compose runs a single `switchyard` application container plus Caddy.

1. Create a workspace and pull deployment artifacts.
```bash
mkdir switchyard && cd switchyard
curl -LO https://raw.githubusercontent.com/CuAuPro/switchyard/master/docker-compose.yml
curl -LO https://raw.githubusercontent.com/CuAuPro/switchyard/master/.env.example
mkdir -p caddy
curl -L https://raw.githubusercontent.com/CuAuPro/switchyard/master/caddy/Caddyfile.template -o caddy/Caddyfile.template
cp .env.example .env
```

2. Set `JWT_SECRET` in `.env`. For production, replace `ROUTER_DOMAIN=localhost` with your deployment's base domain, for example `ROUTER_DOMAIN=apps.example.com`. This gives you `console.apps.example.com` and workload hostnames under `apps.example.com`. See the [complete environment variable reference](docs/environment.md) for optional settings.

3. Use an image built from this version, then start the stack. Switchyard creates and migrates its database on startup.
```bash
docker compose up -d
```

4. Open the console.
- For local testing of the Docker stack, open `https://console.localhost` (trust Caddy’s local CA for localhost TLS). In production, use `console.<ROUTER_DOMAIN>` with your configured scheme and port.
- Complete the first-run setup screen to create the initial admin account.

## Upgrading from an older installation

This version starts with an empty SQLite database on the `switchyard-data` volume. The legacy `backend/switchyard.db` file and existing workload containers are left in place. Create an admin again and register your workloads in the new instance.

## Local Development

For local development, use `.env.local` as a template for root `.env` and set `JWT_SECRET`. When updating an existing `.env`, preserve its secret. `.env.local` is never loaded automatically: all commands use `.env`. Keep all Switchyard settings in this root file; do not create `backend/.env`. The backend resolves the root file from its own location, so starting it from the root or `backend/` directory uses the same settings. Process environment variables take precedence. From the repository root, install the backend and frontend dependencies.

```bash
pnpm --dir backend install
pnpm --dir frontend install
```

Start Caddy for local routing.

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d caddy
```

Start the backend and frontend in separate terminals.

```bash
pnpm --dir backend dev
pnpm --dir frontend start
```

Open `http://localhost:4200`. The backend applies SQLite migrations when it starts. To test routed workloads locally, follow the [Caddy setup for host development](backend/README.md#local-run).

## Compose Files
- `docker-compose.yml`
  - Uses one prebuilt `switchyard` image that serves both API and console UI
  - Loads Switchyard settings with `env_file: .env`, without an overriding `environment` block. Use `.env.example` values for Docker and `.env.local` values for host development; both are templates for the single active `.env` file
  - Publishes only HTTPS on `443`. The development override additionally maps admin port `2019` to localhost. HTTP is disabled by default. To enable it, set `ROUTER_HTTP_PORT` in `.env` and include `-f docker-compose.http.yml` after the other Compose files. Without custom certificates, Caddy manages HTTPS certificates automatically; public domains must resolve to Caddy and allow access to port `443`.

## Behind Coolify or another HTTPS proxy

For deployment through Coolify's UI, paste the complete [`docker-compose.coolify.yml`](docker-compose.coolify.yml) and set `JWT_SECRET` and `ROUTER_DOMAIN` under Environment Variables. Assign the public domains to its Caddy service on internal port `80`; no host port or Compose overrides are needed.

For a stack running separately from Coolify, set `ROUTER_BEHIND_PROXY=true` and an explicit `ROUTER_HTTP_PORT` such as `8910`, then run with `docker-compose.proxy.yml` after the base Compose file. This replaces host HTTPS with an HTTP upstream while public links remain HTTPS. Forward console, app, and staging hostnames to Switchyard's Caddy. See the [Coolify deployment guide](docs/coolify.md) for deployment through its UI.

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

Compose uses `cuaupro/switchyard:latest`. Pull the image and recreate the application container to update:

```bash
docker compose pull switchyard
docker compose up -d switchyard
```

## Troubleshooting
- If Caddy routes are stale, restart Switchyard with `docker compose restart switchyard`.
- If container start/stop fails inside Docker, verify `/var/run/docker.sock:/app/var/run/docker.sock` is not required; Switchyard expects the socket mounted at `/var/run/docker.sock`.
- If compose-mode app start fails immediately, confirm the Docker Compose v2 plugin is installed on the host with `docker compose version`.
- If database initialization fails, inspect the migration error with `docker compose logs switchyard`.

## Project Docs
- Backend internals and API details: `backend/README.md`
- Frontend architecture and workflows: `frontend/README.md`
