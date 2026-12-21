# Switchyard Frontend

Switchyard frontend is an Angular dashboard for operating slot-based deployments.

## Tech Stack
- Angular 21 (standalone)
- RxJS
- Generated API client from backend OpenAPI spec

## Responsibilities
- Authentication and session restore
- Service registration and metadata editing
- Slot operations (start/stop/switch)
- Realtime state updates via WebSocket
- Activity and health visibility

## Local Development
```bash
cd frontend
pnpm install
pnpm start
```

App URL:
- `http://localhost:4200`

## API Base Resolution
Runtime API/WebSocket behavior:
- on `localhost:4200` / `127.0.0.1:4200` -> uses backend at `:4201`
- otherwise -> same-origin (`/api`, `/ws`) so Caddy/reverse proxy handles routing

This keeps local Angular dev simple while working cleanly behind `console.<domain>:<caddy-port>`.

## Frontend Runtime Config Reference
The frontend can run with zero extra config in most setups. These are the runtime knobs:

| Variable / Source | Required | Default Behavior | Description |
| --- | --- | --- | --- |
| Browser location (`window.location`) | Yes | used automatically | Determines whether app uses local-dev direct backend (`:4201`) or same-origin API routing. |
| `window.__SWITCHYARD_API_BASE__` | No | unset | Explicit browser global override for API base URL. |
| `window.__SWITCHYARD_WS_BASE__` | No | unset | Explicit browser global override for WebSocket base URL. |

Notes:
- In Docker/Caddy mode, use same-origin routing through Caddy.
- In production compose, the built frontend is served by the combined `switchyard` container and proxied by Caddy.
- In pure local Angular dev (`pnpm start`), the app auto-targets `http://localhost:4201` and `ws://localhost:4201/ws`.
- If you host frontend behind a different gateway, set API/WS overrides to that gateway origin.

## Scripts
- `pnpm start` - Angular dev server
- `pnpm run build` - production build
- `pnpm run watch` - build watch mode
- `pnpm test` - Karma/Jasmine tests
- `pnpm run swagger:generate` - regenerate typed API client

## OpenAPI Client Workflow
When backend API schemas change:
1. `cd backend && pnpm run swagger:generate`
2. `cd frontend && pnpm run swagger:generate`
3. update UI code only if model shapes changed
4. run `pnpm test -- --watch=false` and `pnpm run build`

## Key Areas
- `src/app/core/config/app-env.ts` - runtime API/WS base resolution
- `src/app/core/services/*` - auth, API, realtime services
- `src/app/pages/workspace/*` - shared navigation, feedback, confirmations, and refresh lifecycle
- `src/app/pages/apps/*` - app list and new-app flow
- `src/app/pages/apps/app-detail/*` - app header and scoped app state; Overview, History, Logs, and Settings each have their own folder with TypeScript, HTML, and SCSS
- `src/app/pages/system/*` - system metrics
- `src/app/pages/login/*` - login flow
- `src/app/rest-api/*` - generated OpenAPI client

## UI Semantics
- `Slot A` and `Slot B` are stable slot identities.
- New apps start Slot A as production and Slot B as staging. Routing traffic to the other slot swaps their roles.
- The Apps workspace exposes Overview, History, Logs, and Settings. System metrics live on a separate page.

## Application environment variables

In **New app → Advanced settings** and **App settings → Environment variables**, use the **Paste / Upload file** switch. Paste a complete `.env` file, or drop it into the upload area or browse for it. A loaded file shows its filename and variable count; choose **Review & edit** to inspect the text. Switching modes preserves the draft. Uploading reads the file locally into the editable field; review it before submitting the form. In existing apps, choose a stopped slot before editing or importing values. Saving updates that slot's variables; omitted keys remain unchanged until explicitly removed.

The parser supports blank lines, full-line and inline `#` comments, whitespace around `=`, optional `export`, single/double/backtick quotes, and quoted multiline values. Quoted values preserve `#` and `=`; double-quoted `\n` and `\r` become line breaks and carriage returns. Dollar signs stay literal, with no variable interpolation or shell evaluation. Duplicate keys use the last value. Empty assignments are supported.

Uploads are limited to 64 KB. Invalid entries report their line number without displaying the value, and an invalid upload leaves the editable text unchanged. Neither selecting a file nor parsing it starts a deployment.

## Compose YAML input

**New app** (Compose mode) and **Deploy release** use the same **Paste / Upload file** control as environment variables. Paste YAML directly, or drop/browse for a `.yml` or `.yaml` file up to 64 KB. The loaded-file card shows its name, size, and line count; **Review & edit** opens the unchanged text, including comments and formatting. Switching modes preserves the draft. Uploading does not submit or deploy it; the backend validates Compose when the form is submitted.

## Slot lifecycle actions

Stopping production is available under **Slot actions → Stop slot**. It first shows the normal slot confirmation, then a separate danger warning. Only the second confirmation sends the explicit production-stop acknowledgement. The action stops the container without switching Caddy's production route. **Start slot** is available for a stopped production slot. Automatic failover, when enabled, may subsequently move traffic to healthy staging.

Container state distinguishes **Stopped**, **Not present**, and **Runtime unreachable**. After removal, the slot keeps its saved release but shows **Not present**, hides container removal/log actions, and offers **Recreate container**. Docker inspection failures are shown as unreachable rather than absent. Variables can be edited while a container is stopped or absent.

## Host port publishing

Docker image apps default to **Publish host ports: off**. Switchyard creates their containers on its shared Docker network without a Docker `-p` mapping. Caddy reaches the container's internal HTTP port directly; two slots can use the same internal port.

Enable **New app → Advanced settings → Publish host ports** only when direct VM-port access is needed. After creation, use **App settings → Slot settings → Publish host ports** to configure each image slot independently. Saving the setting does not modify a running container; recreate or redeploy that slot to apply it. The page shows a notice when an existing container still has an old host-port mapping. Enabled mappings bind on the VM's network interfaces, using Switchyard's allocated host port.

Compose workloads continue using their shared network and do not publish host ports. Private image workloads require Switchyard's `DOCKER_NETWORK` to be configured. This setting does not change the ports used by Caddy itself.

## Compose healthcheck selector

When Compose YAML contains an enabled `healthcheck`, the health-check dropdown in **New app** and **App settings** shows **Docker health check** and is disabled. A short note identifies Compose as the source. Checks disabled with `disable: true` or `test: [NONE]` do not lock the control. Editing or removing the check updates the New app control immediately; saved app settings use a detection flag from the stored Compose configuration. This is a UI selection rule; it does not change the health-check execution engine.

## Notifications

Workspace errors and success messages appear at the bottom right of the visible screen and stay in place while scrolling. Both can be dismissed. Long messages scroll inside the notification rather than extending the page, and the notification area adapts to narrow screens.
