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

See the [complete environment reference](../docs/environment.md) for all variables, defaults, Docker and host-development settings, HTTP opt-in, TLS, and the difference between public domains and internal target addresses.

All runs use root `.env`. `.env.example` and `.env.local` are commented templates, never automatically loaded. Production uses built-in Docker defaults for Caddy admin and both console upstreams; local development overrides those addresses.

## Local Run
```bash
cd backend
pnpm install
pnpm run dev
```

To test routing with Caddy, run `docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d caddy` from the repository root. The `.env.local` template contains these values; copy/adapt them into root `.env` before starting the backend. The shared network defaults to `switchyard-net`. Use origins Caddy can reach on your host.

```env
CADDY_ADMIN_URL=http://localhost:2019
CONSOLE_TARGET_ORIGIN=http://host.docker.internal:4200
CONSOLE_API_TARGET_ORIGIN=http://host.docker.internal:4201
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

Compose and the backend use `switchyard-net` by default. Set `DOCKER_NETWORK` in root `.env` only to use a different shared network.

## Routing Behavior
The app’s full production hostname determines its routes. For hostname `api.example.com`, generated Caddy routes include:
- `slot-a-api.example.com`
- `slot-b-api.example.com`
- `staging-api.example.com` (non-active slot)
- `api.example.com` (active slot)
- `ROUTER_CONSOLE_HOST` for the console UI + API reverse proxy

Compose apps with multiple HTTP services use `<hostname-first-label>--<service>.<remaining-domain>` so different apps can reuse service names. Configure a health check and opt in under app settings to enable automatic failover.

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

## Slot stop and removal

`POST /api/services/{serviceId}/environments/{label}/stop` accepts an optional JSON body. When the slot is production, `{ "confirmProductionStop": true }` is required; otherwise the request is rejected before Docker is called. Stopping does not move the production route. Removing the active slot remains blocked until traffic moves elsewhere.

The API reports `containerState` as `running`, `stopped`, `missing`, or `unknown`. Removal records `missing` while retaining the saved release for recreation through the start action. Runtime inspection preserves the distinction between an absent container and an unavailable Docker daemon.

## Workload port publishing

Image containers no longer publish a VM host port by default. Each slot stores `publishHostPorts` in environment metadata, defaulting to `false` when absent. Set it in an app registration environment or update it with `PATCH /api/services/{serviceId}` and `environments: [{ label: "slot-a", publishHostPorts: true }]` to opt in. Only image slots support enabling this setting.

When disabled, no host port is allocated for new runtimes and `docker run` omits `-p`. Caddy and health checks use the shared Docker network. When enabled, image slots receive allocated host ports and `-p hostPort:containerPort` mappings on the VM interfaces.

A saved setting is applied on the next slot recreation/redeployment. Existing containers retain their current bindings until then; their recorded `hostPort` remains visible in the API until replacement. Disabling publishing on older deployments does not silently restart production containers. Compose workloads remain network-only and do not allocate host ports.

Deploy is available for a production slot after its container is stopped. The backend verifies the live Docker state before accepting that deployment; running or unreachable production runtimes remain blocked. Deploying restarts that slot with the new release while retaining the production route, so it serves production traffic as soon as it starts. The other slot is unchanged. Normal staging deployment and promotion remain available for updates without planned downtime.

The Deploy dialog loads the selected slot's current Compose source (or image) from `GET /api/services/{serviceId}/environments/{label}/release-source`. This endpoint requires admin/operator permissions and uses `Cache-Control: no-store`; source YAML is not added to general service/history responses. Each dialog opening reloads that slot's source, while edits remain intact until the dialog closes. The optional release label starts empty for the new deployment.
