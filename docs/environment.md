# Environment configuration

All runs use the repository-root `.env`. `.env.example` is the Docker deployment template; `.env.local` is the host-development template. Neither template is loaded automatically. Copy/adapt one into `.env`, preserving your existing secret. There is no `backend/.env`.

The backend resolves root `.env` independently of its working directory. Process environment values take precedence. Compose reads root `.env` for interpolation and passes it into Switchyard with `env_file: .env`. Restart/recreate the affected process or container after changing settings. Comments, blank lines, and quoted values are supported. Leave optional settings absent or commented out to use defaults; an empty assignment can override a default.

## Authentication and runtime

| Variable | Default | Purpose |
| --- | --- | --- |
| `JWT_SECRET` | Required | Secret used to sign login tokens. Set a long random secret before startup; keep it private and preserve it across upgrades. Changing it invalidates existing tokens. |
| `JWT_EXPIRES_IN` | `1h` | Login token lifetime; use a duration such as `30m`, `1h`, or `7d`. |
| `NODE_ENV` | `production` in the Docker image; otherwise unset | Standard Node runtime mode. Set `development` for host development. It does not enable HTTP or change the fixed API port. |
| `ENABLE_API_DOCS` | `false` | Set `true` to serve `/docs` and `/swagger.json`. |

The backend always listens on `4201`. Switchyard's own listening port is not configurable through `PORT`. SQLite data is stored at `.switchyard/data/switchyard.db` relative to the backend working directory; Compose persists it in the `switchyard-data` volume.

## Public routing and TLS

| Variable | Default | Purpose |
| --- | --- | --- |
| `ROUTER_CONSOLE_HOST` | Required | Complete console hostname, such as `console.internal.example.org`, without a scheme, port, or path. It is independent of app hostnames. |
| `ROUTER_BEHIND_PROXY` | `false` | Set `true` when Coolify or another proxy terminates public HTTPS. Caddy serves internal HTTP on `80`, public links stay HTTPS on `443`, and Caddy passes HTTPS forwarding headers to upstream apps. Use the proxy Compose override to avoid binding host `443`. |
| `ROUTER_HTTP_PORT` | Unset: HTTP unpublished | Explicit host port for plain HTTP. For standalone HTTP include `docker-compose.http.yml`; behind an HTTPS proxy include `docker-compose.proxy.yml` instead. Setting the variable alone does not publish HTTP. Use a valid port such as `8080`. |
| `CADDY_TLS_CERT_FILE` | Unset | Custom certificate path inside Caddy. Set together with the key path and add the corresponding read-only file mounts to Caddy. |
| `CADDY_TLS_KEY_FILE` | Unset | Custom private-key path inside Caddy. Both TLS paths must be configured to use custom certificates. |

In standalone mode (`ROUTER_BEHIND_PROXY=false`), with HTTP unset, routes and links use HTTPS on `443`, and Caddy's automatic HTTP redirects are disabled so it does not open a port-80 listener. Without custom certificates, Caddy manages certificates automatically. Public DNS and port `443` must reach Caddy for TLS-ALPN certificate issuance. Localhost names use Caddy's local CA; clients must trust that CA. Persist Caddy's data directory to retain certificates and keys.

In standalone mode, with HTTP explicitly enabled and no custom certificate pair, generated app links/routes use HTTP. With custom certificates, app links use HTTPS and the console also has an HTTP route when HTTP is enabled.

To opt in to HTTP:

```dotenv
# root .env
ROUTER_HTTP_PORT=8080
```

```sh
docker compose -f docker-compose.yml -f docker-compose.http.yml up -d
# Host development: include both overrides in this order.
docker compose -f docker-compose.yml -f docker-compose.dev.yml -f docker-compose.http.yml up -d caddy
```

HTTP is not published by either the base file or the development override. In standalone mode HTTPS uses `443`; the development override additionally publishes Caddy admin on `127.0.0.1:2019`.

## Internal addresses

These defaults match the standard Docker deployment. Omit these variables from production `.env` unless the topology differs. They are internal upstream addresses, independent of public DNS.

| Variable | Backend default | Purpose |
| --- | --- | --- |
| `CADDY_ADMIN_URL` | `http://caddy:2019` | Admin API used to load and confirm generated Caddy routes. For a host backend, use `http://localhost:2019` with the development override. An explicitly empty value disables startup route synchronization; route changes then cannot be applied. |
| `CONSOLE_TARGET_ORIGIN` | `http://switchyard:4201` | Console UI upstream as reached from Caddy. For Angular on the host, use `http://host.docker.internal:4200`. |
| `CONSOLE_API_TARGET_ORIGIN` | `http://switchyard:4201` | Console API and WebSocket upstream as reached from Caddy. For the backend on the host, use `http://host.docker.internal:4201`. |
| `ROUTER_TARGET_HOST` | `http://localhost` | Origin used for fallback access to workloads' published host ports, especially HTTP health checks. Include a scheme but no workload port; Switchyard appends the allocated port. This is **not** the public domain setting. With shared-network routing and no published ports, leave it unset. In a container, localhost refers to that container; choose a reachable Docker-host address if you need published-port fallback. |

`host.docker.internal` works with Docker Desktop. On Linux, configure an appropriate host-gateway mapping or reachable host address for host development.

## Docker and health monitoring

| Variable | Default | Purpose |
| --- | --- | --- |
| `DOCKER_NETWORK` | `switchyard-net` | Shared Docker network used by Caddy, Switchyard, and managed workloads. Compose and the backend use the same default. Override only to choose a different network name. |
| `HEALTH_USE_CONTAINER_TARGETS` | `true` | Prefer container DNS addresses for HTTP endpoint health checks. Set `false` for a host backend that cannot resolve container names. Does not disable Docker health checks or all HTTP target fallbacks. |
| `HEALTH_CHECK_INTERVAL_MS` | `30000` | Health polling interval in milliseconds. |
| `PORT_RANGE_START` | `4100` | First candidate host port for image slots with host port publication explicitly enabled. |
| `PORT_RANGE_END` | `4700` | Last candidate host port for image slots with host port publication explicitly enabled. |

Managed workloads do not publish host ports by default. Port-range settings do not enable publication; use the per-slot UI toggle. Compose workloads use the shared network. The Docker socket mount gives Switchyard access to the Docker daemon.

Caddy's `CADDY_ADMIN` is set directly in Compose to `0.0.0.0:2019` for the bootstrap Caddyfile. It is not a Switchyard root `.env` setting. The base Compose file does not publish that admin port to the host.

## Frontend and deployed applications

The console uses its browser origin for API/WebSocket connections. When Angular runs locally on `4200`, it uses backend `4201`. There are no frontend `.env` variables. Custom integrations can set the browser globals `__SWITCHYARD_API_BASE__` and `__SWITCHYARD_WS_BASE__` before the frontend loads; these are not environment variables and are not injected from `.env`.

Switchyard's root `.env` configures Switchyard itself. Variables pasted/uploaded for a managed slot configure that workload instead. Image workloads receive `PORT` and `APP_PORT` based on their configured application port; these do not change Switchyard's own fixed port. Compose services also receive their configured service port through those runtime variables.

## Workload Compose .env references

Uploaded Compose YAML may keep `env_file: .env`, `env_file: ./.env`, or the equivalent list/object syntax. Paste or upload that file separately in the slot environment variables editor. Switchyard uses those parsed variables for the reference, including background services that are not HTTP routes. It never reads the referenced path from the host or borrows Switchyard's own `.env`. The uploaded YAML is retained; only the generated deployment file replaces the reference with environment values. Uploaded values are literal, including dollar signs.

Other env-file names/paths remain unsupported because the UI supplies one variable set per slot. Multiple distinct env files must be combined before upload. Existing explicit Compose `environment` values override the env-file values; routed services additionally receive Switchyard's slot runtime overrides as before. No supplied variables means an empty replacement set; Docker image defaults remain available. Inline builds, external extends/includes, and interpolated image tags still require a self-contained prebuilt deployment YAML.

## Coolify and other HTTPS reverse proxies

See [the Coolify deployment guide](coolify.md) for deployment through the UI and the three-domain setup. `ROUTER_BEHIND_PROXY=true` separates internal HTTP from public HTTPS. It does not publish a host port by itself. Use `docker-compose.proxy.yml` to replace the standalone `443:443` mapping with your explicitly selected HTTP port. Alternatively, when Coolify reaches Caddy over a shared Docker network, remove host mappings and target Caddy's internal `80` directly. Do not combine the standalone HTTP and proxy overrides.

For Coolify's UI deployment, use the complete `docker-compose.coolify.yml` on its own. It explicitly enables proxy mode and declares the required `JWT_SECRET` / `ROUTER_CONSOLE_HOST` inputs; Coolify supplies the resource `.env`. No host HTTP port is required in that topology. See [the UI deployment steps](coolify.md#deploy-entirely-through-coolifys-ui).

## App hostnames

Each app requires a full production `hostname` when created, such as `ui.dashboard.example.com`; its display name can be `Frontend of App`. The label is preserved as typed, while Switchyard derives a separate stable Docker/Compose identifier such as `frontend-of-app`. Configure other apps independently, such as `api.other-project.net`. No global app domain or console-subdomain setting is used.

Switchyard derives `staging-ui.dashboard.example.com`, `slot-a-ui.dashboard.example.com`, and `slot-b-ui.dashboard.example.com`. For Compose with multiple routed services, the first label gains the service name: `ui--web.dashboard.example.com`, with the same staging/slot prefixes. All generated addresses must be valid and distinct from other apps and the console. Local names such as `ui.localhost` are supported.

Change an app hostname in App settings. The proposed production/staging addresses are shown before saving. Saving confirms Caddy's new routes before storing the change and does not restart containers. A rejected or unconfirmed update retains the previous saved hostname and attempts to restore its routes. Add the new DNS records and Coolify domains before switching; saving does not configure your DNS provider or Coolify.

The SQLite migration preserves existing apps and containers but does not infer a hostname. Apps without one have no generated routes and cannot deploy until a hostname is saved in App settings. Configure `ROUTER_CONSOLE_HOST` before starting the updated backend. There is no legacy domain fallback.
