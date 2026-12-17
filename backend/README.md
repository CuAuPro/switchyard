# Switchyard Backend

Switchyard backend is an Express API that manages slot-based deployments, container lifecycle, health checks, and Caddy router generation.

## Tech Stack
- Node.js 22
- Express 5
- SQLite via `better-sqlite3`
- WebSockets (`/ws`) for realtime events

## Responsibilities
- Register and update one managed service with `slot-a` and `slot-b`.
- Start/stop slot containers via Docker CLI.
- Switch active traffic between slots.
- Generate and push Caddy config through the admin API.
- Emit service/deployment/health events for the UI.

## Runtime Endpoints
- API base: `http://localhost:4201/api`
- Health: `GET /healthz`
- WebSocket: `ws://localhost:4201/ws`
- API docs: `/docs` (enabled only when `ENABLE_API_DOCS=true`)

## Environment Variable Reference

Copy the root `.env.example` to `.env` and set `JWT_SECRET`. Set `ROUTER_DOMAIN` to your base domain for production. The template uses `localhost` for local testing.

The backend listens on port `4201`. Switchyard stores its SQLite database at `.switchyard/data/switchyard.db` under the backend working directory. Compose mounts the `switchyard-data` volume there and uses `http://switchyard:4201` for console and API traffic and `http://caddy:2019` for the Caddy admin API.

### Optional settings in Compose

| Variable | Default | Description |
| --- | --- | --- |
| `ROUTER_CONSOLE_SUBDOMAIN` | `console` | Console hostname prefix. |
| `ROUTER_HTTP_PORT` | `8080` | Public HTTP port for the bundled router and generated links. |
| `ROUTER_TARGET_HOST` | `http://localhost` | Fallback origin for published workload ports. Set it to an address reachable from the process or container making the request. `ROUTER_DOMAIN` controls public hostnames. |
| `CADDY_TLS_CERT_FILE`, `CADDY_TLS_KEY_FILE` | Unset | Set both to enable custom TLS for generated routes. Paths must be accessible inside Caddy. |
| `DOCKER_NETWORK` | `switchyard-net` | Shared Docker network for Switchyard, Caddy, and managed workloads. |
| `HEALTH_CHECK_INTERVAL_MS` | `30000` | Health polling interval in milliseconds. |
| `JWT_EXPIRES_IN` | `1h` | Login token lifetime. |
| `PORT_RANGE_START` | `4100` | First host port considered for slot allocation. |
| `PORT_RANGE_END` | `4700` | Last host port considered for slot allocation. |
| `SWITCHYARD_IMAGE` | `cuaupro/switchyard:latest` | Combined backend and console image. |

### Additional backend settings

Set these in the backend process environment for direct runs, or in a Compose override file for container runs.

| Variable | Backend default | Description |
| --- | --- | --- |
| `CADDY_ADMIN_URL` | Unset | Caddy admin API endpoint. Required to push routes. |
| `CONSOLE_TARGET_ORIGIN` | `http://frontend:80` | Console UI upstream as seen from Caddy. |
| `CONSOLE_API_TARGET_ORIGIN` | `http://backend:4201` | Console API and WebSocket upstream as seen from Caddy when `DOCKER_NETWORK` is set. |
| `HEALTH_USE_CONTAINER_TARGETS` | Enabled when `DOCKER_NETWORK` is set | Prefer Docker DNS targets for health checks. |
| `ENABLE_API_DOCS` | `false` | Enables `/docs` and `/swagger.json`. |

## Local Run
```bash
cd backend
pnpm install
pnpm run dev
```

To test routing with Caddy, run `docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d caddy` from the repository root. Set these values in the backend process environment before starting the backend. Use the same `DOCKER_NETWORK` name as the Compose stack and use origins Caddy can reach on your host.

```env
CADDY_ADMIN_URL=http://localhost:2019
CONSOLE_TARGET_ORIGIN=http://host.docker.internal:4200
CONSOLE_API_TARGET_ORIGIN=http://host.docker.internal:4201
DOCKER_NETWORK=switchyard-net
HEALTH_USE_CONTAINER_TARGETS=false
```

To build the sample workload image, run `docker build -t switchyard-sample ./sample-app` from the repository root.

Then open the frontend console and complete the first-run setup screen to create the initial admin account.

## Database migrations

Add a numbered SQL file to `backend/migrations` for each schema change. Switchyard applies pending files in order before starting the API. It records each migration and its checksum in the same transaction. Keep applied files intact and add a new file to make further changes.

## Docker Runtime Notes

The combined image includes the compiled backend, SQL migrations, production dependencies, Docker CLI with Compose, and the built Angular console in `/app/public`.

For host Docker control from the backend container, mount:
- `/var/run/docker.sock:/var/run/docker.sock`

And set:
- `DOCKER_NETWORK=<your-network>`

## Routing Behavior
Generated Caddy routes include:
- `slot-a-<service>.<domain>`
- `slot-b-<service>.<domain>`
- `staging-<service>.<domain>` (non-active slot)
- `<service>.<domain>` (active slot)
- `console.<domain>` for UI + API reverse proxy

Compose apps with multiple HTTP services use `<app>--<service>.<domain>` so different apps can reuse service names. Configure a health check and opt in under app settings to enable automatic failover.

## PNPM Scripts
- `pnpm run dev` - watch mode
- `pnpm run build` - production compile
- `pnpm run test` - Jest test suite
- `pnpm run caddyfile` - regenerate and push Caddy config
- `pnpm run swagger:generate` - rebuild OpenAPI specs

## Directory Highlights
- `src/services/serviceRegistry.ts` - core orchestration logic
- `src/jobs/healthMonitor.ts` - periodic health checks and failover signals
- `src/lib/caddyfile.ts` - Caddy config generation and push
- `src/lib/docker.ts` - Docker command wrapper
- `src/openapi/*` - schema + OpenAPI generation
