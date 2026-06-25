# Switchyard Backend

Switchyard backend is an Express API that manages slot-based deployments, container lifecycle, health checks, and Caddy router generation.

## Tech Stack
- Node.js 22
- Express 5
- Prisma 7
- SQLite (default) or PostgreSQL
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

## Environment Model
- Root `.env` is the canonical shared template for Docker Compose and server-style runs.
- `backend/.env` is only for host-local backend runs outside Docker.
- `scripts/init-local.sh` creates `backend/.env` automatically when it is missing and starts Caddy from the root `docker-compose.yml`.
- `pnpm run env:local` recreates `backend/.env` on demand. Pass `-- --force` to overwrite an existing file.

## Environment Variable Reference
Use `.env.example` as the base shared template, then apply host-local overrides in `backend/.env` only when running the backend directly on your machine.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | `file:./switchyard.db` | Prisma datasource URL. Supports SQLite (`file:`) and PostgreSQL (`postgresql://...`). |
| `JWT_SECRET` | Yes | `dev-secret-change-me` | Secret used to sign JWT tokens. Set a strong value in non-dev environments. |
| `JWT_EXPIRES_IN` | No | `1h` | JWT TTL (for example `15m`, `1h`, `24h`). |
| `CADDY_ADMIN_URL` | Yes | `http://caddy:2019` | Caddy admin API endpoint used when pushing generated router configs. |
| `CADDY_TLS_CERT_FILE` | No | empty | Absolute path to custom TLS certificate file for generated HTTPS routes (requires key file too). |
| `CADDY_TLS_KEY_FILE` | No | empty | Absolute path to custom TLS private key file for generated HTTPS routes (requires cert file too). |
| `ROUTER_DOMAIN` | Yes | `switchyard.localhost` | Base domain for service and console hosts. |
| `ROUTER_CONSOLE_SUBDOMAIN` | Yes | `console` | Console subdomain prefix. Produces `console.<ROUTER_DOMAIN>`. |
| `CONSOLE_TARGET_ORIGIN` | Yes | `http://switchyard:4201` | Upstream target for console UI traffic inside generated Caddy config. In production compose this points back to the combined Switchyard container, which serves the built frontend. |
| `ROUTER_TARGET_HOST` | Yes | `http://localhost` | Host fallback for host-port targets (when container DNS is unavailable). |
| `DOCKER_AUTOSTART` | No | `true` | If `true`, backend will create/manage workload containers via Docker CLI. |
| `DOCKER_NETWORK` | No | empty | Docker network name for started workload containers (recommended for Caddy DNS routing). |
| `HEALTH_CHECK_INTERVAL_MS` | No | `30000` | Health polling interval in milliseconds. |
| `HEALTH_USE_CONTAINER_TARGETS` | No | auto | If `true`, health checks prefer container DNS target before host-port fallback. |
| `PORT_RANGE_START` | No | `4100` | First host port considered for slot allocation. |
| `PORT_RANGE_END` | No | `4700` | Last host port considered for slot allocation. |
| `ENABLE_API_DOCS` | No | `false` | Enables `/docs` and `/swagger.json` at runtime. |
| `SHADOW_DATABASE_URL` | No | empty | Optional Prisma shadow DB URL for `prisma migrate dev`. |

## Local Run
```bash
cd backend
# create backend/.env with the host-local values below
# DATABASE_URL=file:./switchyard.db
# JWT_SECRET=dev-secret-change-me
# JWT_EXPIRES_IN=1h
# ROUTER_DOMAIN=switchyard.localhost
# ROUTER_CONSOLE_SUBDOMAIN=console
# CONSOLE_TARGET_ORIGIN=http://host.docker.internal:4200
# CADDY_ADMIN_URL=http://localhost:2019
# ROUTER_TARGET_HOST=http://localhost
# DOCKER_AUTOSTART=true
# DOCKER_NETWORK=switchyard-net
# HEALTH_CHECK_INTERVAL_MS=30000
# HEALTH_USE_CONTAINER_TARGETS=false
# PORT_RANGE_START=4100
# PORT_RANGE_END=4700
pnpm install
pnpm exec prisma migrate dev --name init
pnpm run dev
```

Then open the frontend console and complete the first-run setup screen to create the initial admin account.

## Docker Runtime Notes
The production runtime image is intentionally compact:
- includes backend `dist/`, production dependencies, Docker CLI, and the built frontend assets
- includes Prisma CLI and `prisma/` migrations so `prisma migrate deploy` can run at runtime

Production compose uses a single `switchyard` container for both API and console traffic. The backend serves the built Angular app from `/app/public`, while Caddy still fronts the public routes and internal subdomain routing.

Operational implication:
- run migrations during init or CI/CD before long-running startup
- example:
```bash
pnpm run bootstrap
```

For host Docker control from the backend container, mount:
- `/var/run/docker.sock:/var/run/docker.sock`

And set:
- `DOCKER_AUTOSTART=true`
- `DOCKER_NETWORK=<your-network>`

## Key Env Vars
- `DATABASE_URL`
- `JWT_SECRET`
- `CADDY_ADMIN_URL`
- `ROUTER_DOMAIN`
- `ROUTER_CONSOLE_SUBDOMAIN`
- `ROUTER_TARGET_HOST`
- `DOCKER_AUTOSTART`
- `DOCKER_NETWORK`
- `PORT_RANGE_START` / `PORT_RANGE_END`
- `ENABLE_API_DOCS`

## Routing Behavior
Generated Caddy routes include:
- `slot-a-<service>.<domain>`
- `slot-b-<service>.<domain>`
- `staging-<service>.<domain>` (non-active slot)
- `<service>.<domain>` (active slot)
- `console.<domain>` for UI + API reverse proxy

## PNPM Scripts
- `pnpm run dev` - watch mode
- `pnpm run build` - production compile
- `pnpm run test` - Jest test suite
- `pnpm run prisma:generate` - regenerate Prisma client
- `pnpm run prisma:migrate` - run Prisma migrate dev
- `pnpm run env:local` - write a host-local `backend/.env` template from root `.env` values/defaults
- `pnpm run bootstrap` - run deploy migrations, report setup status, and sync Caddy
- `pnpm run caddyfile` - regenerate and push Caddy config
- `pnpm run swagger:generate` - rebuild OpenAPI specs

## Directory Highlights
- `src/services/serviceRegistry.ts` - core orchestration logic
- `src/jobs/healthMonitor.ts` - periodic health checks and failover signals
- `src/lib/caddyfile.ts` - Caddy config generation and push
- `src/lib/docker.ts` - Docker command wrapper
- `src/openapi/*` - schema + OpenAPI generation
