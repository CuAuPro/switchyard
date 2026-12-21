# Switchyard Initialization Guide

Copy `.env.example` to `.env` and set `JWT_SECRET`. Set `ROUTER_CONSOLE_HOST` to the complete console hostname. Enter each app’s full production hostname in the New app screen.

## Run the bundled stack

With an image built from this version, run `docker compose up -d`. Switchyard initializes SQLite on the `switchyard-data` volume and configures Caddy. Open the console and complete first-run setup to create the initial admin account.

## Develop on the host

Follow the [local development steps](README.md#local-development) to install dependencies and start the backend and frontend. For routing tests, use the [host-local Caddy settings](backend/README.md#local-run).
