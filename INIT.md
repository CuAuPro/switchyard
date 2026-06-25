# Switchyard Initialization Guide

Run this once before bringing up the full docker-compose stack to ensure dependencies are installed, the database is migrated, and the Caddy router is generated.

Root `.env` is the canonical shared env file. Host-local backend runs may additionally use `backend/.env`, which `scripts/init-local.sh` creates automatically when missing.
You can also recreate that file directly with `cd backend && pnpm run env:local`.

## Quick Start
```bash
cd scripts
./init-local.sh
```

This script performs:
1. `pnpm install` inside `backend/`, `frontend/`, and `sample-app/`.
2. `pnpm run bootstrap` inside `backend/` to run migrations, report setup status, and sync the router.
3. `docker build -t switchyard-sample ./sample-app` (if Docker CLI is detected) so the backend can launch sample containers automatically.

Before running compose, ensure `caddy/Caddyfile` exists locally:
```bash
cp caddy/Caddyfile.template caddy/Caddyfile
```
Then set custom TLS cert paths in `caddy/Caddyfile` if needed.

Once it finishes (intended for local development), start the whole stack:
```powershell
docker compose up -d caddy
```

Then run the backend and frontend locally, open the console, and complete the first-run setup screen to create the initial admin account.

For production-style compose with prebuilt images, use the root `scripts/init.sh` or `scripts/init.ps1` instead. Those scripts bootstrap the combined `switchyard` container before `docker compose up -d`.

## Notes
- Run the script from Git Bash/WSL on Windows or any POSIX shell (macOS/Linux). For PowerShell-only environments, mirror the steps manually.
- Re-run the script whenever you pull new migrations or need to refresh local bootstrap tasks.
- Feel free to edit `scripts/init-local.sh` if your environment requires extra setup steps.
