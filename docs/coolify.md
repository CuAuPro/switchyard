# Switchyard behind Coolify

Coolify owns public HTTPS and certificates. Switchyard's Caddy receives internal HTTP and still manages production, staging, promotion, and rollback. Coolify deploys Switchyard; workloads created by Switchyard remain managed by Switchyard.

```text
Browser -- HTTPS :443 --> Coolify proxy -- HTTP --> Switchyard Caddy :80 --> selected slot
```

## Deploy entirely through Coolify's UI

Use an image built with reverse-proxy mode support. The standalone [`docker-compose.coolify.yml`](../docker-compose.coolify.yml) is the complete deployment definition; do not combine it with the base file or other overrides.

1. In Coolify, create a **Docker Compose Empty** resource and paste the entire file. For a Git-based Compose resource, set Docker Compose Location to `/docker-compose.coolify.yml` instead.
2. In the resource's **Environment Variables**, enter your secret and complete console hostname:

   ```dotenv
   JWT_SECRET=<your-long-random-secret>
   ROUTER_CONSOLE_HOST=console.something.domain
   ```

3. Configure the three domains listed below on the **caddy** service, using public HTTPS and internal target port **80**. Do not assign them to the `switchyard` backend service.
4. Click **Deploy** in Coolify.

No CLI commands, external Caddyfile, or repository-local `.env` upload are required for the pasted-definition workflow. Coolify supplies the resource's environment file; optional settings can be pasted in its Environment Variables editor. Preserve your existing JWT secret if moving an installation.

The Coolify definition enables `ROUTER_BEHIND_PROXY=true`, uses backend defaults for internal Caddy/console addresses, and persists both Switchyard and Caddy data in named volumes. It exposes Caddy's port `80` only on Docker networking, without publishing any host ports. The proxy gets service routes through Coolify's normal managed deployment; use its normal Compose mode so Coolify adds the proxy routing/network configuration. Switchyard uses `switchyard-net` for the managed workloads, with an optional `DOCKER_NETWORK` override applied to both the backend and Compose network.

No host HTTP port is required. Coolify reaches Caddy's container directly on internal port `80`.

Set each app’s full production hostname in Switchyard’s New app screen or App settings. It is independent of the console hostname. Leave the default internal Caddy/console origins unchanged for this Docker deployment. Custom Caddy certificate/key settings are ignored in proxy mode because TLS belongs to Coolify. Both the console and managed workloads receive HTTPS forwarding headers, while public links remain `https://` on standard `443`.

## Forward the three domains

For an app with production hostname `ui.dashboard.example.com` and console hostname `console.something.domain`, configure these three public HTTPS domains to use the **same Switchyard Caddy upstream**:

| Public hostname | Switchyard destination |
| --- | --- |
| `console.something.domain` | Switchyard console, API, and WebSocket endpoint |
| `ui.dashboard.example.com` | Current production slot |
| `staging-ui.dashboard.example.com` | Current staging slot |

Create matching DNS records pointing to the Coolify server. Keep each request's original Host header. Let Coolify terminate HTTPS and preserve WebSocket upgrades. Promotion changes Switchyard's internal route; it needs no Coolify route change.

Assign all three domains to the `caddy` service with HTTPS and internal target port `80`. Coolify creates the proxy rules automatically. The standalone definition already exposes port `80` on Docker networking without publishing host ports.

See Coolify's [Domains](https://coolify.io/docs/core/networking/domains) and [Networking](https://coolify.io/docs/core/networking-in-coolify) documentation for the UI settings.

Only those three domains need forwarding for console, production, and staging. If you also use Switchyard's direct slot links, forward `slot-a-ui.dashboard.example.com` and `slot-b-ui.dashboard.example.com` too. Additional apps need their own production/staging domains or a wildcard route and certificate covering them. Wildcard DNS alone does not create proxy routes.

## Verify

After deploying the new Switchyard image, check that the console loads through HTTPS, its WebSocket connects through `wss://`, and its app links use HTTPS without the private upstream port. Deploy to staging and promote; the same production/staging hostnames should then reach their newly assigned slots.

Use your configured console hostname and each app’s generated hostnames. Assign application domains to Caddy rather than directly to Switchyard's API port `4201`, so requests pass through slot routing.
