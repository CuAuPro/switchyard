# Switchyard Initialization Guide

Run this once before bringing up the full docker-compose stack to ensure dependencies are installed, the database is migrated, and the Caddy router is generated.

## Quick Start
```bash
cd scripts
./init-local.sh
```

This script performs:
1. `pnpm install` inside `backend/`, `frontend/`, and `sample-app/`.
2. `pnpm exec prisma migrate deploy` (falls back to `migrate dev` on first run).
3. `pnpm run caddyfile` to emit the latest Caddyfile preview and push it via the admin API if configured.
4. `docker build -t switchyard-sample ./sample-app` (if Docker CLI is detected) so the backend can launch sample containers automatically.

Before running compose, ensure `caddy/Caddyfile` exists locally:
```bash
cp caddy/Caddyfile.template caddy/Caddyfile
```
Then set custom TLS cert paths in `caddy/Caddyfile` if needed.

Once it finishes (intended for local development), start the whole stack:
```powershell
docker compose up --build
```

Then open the console and complete the first-run setup screen to create the initial admin account.

## Notes
- Run the script from Git Bash/WSL on Windows or any POSIX shell (macOS/Linux). For PowerShell-only environments, mirror the steps manually.
- Re-run the script whenever you pull new migrations or need to refresh local bootstrap tasks.
- Feel free to edit `scripts/init-local.sh` if your environment requires extra setup steps.
