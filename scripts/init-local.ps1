Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

Write-Host "Switchyard init starting..."

if (Test-Path (Join-Path $Root ".env")) {
  Get-Content (Join-Path $Root ".env") | ForEach-Object {
    if ($_ -match '^\s*#' -or $_ -notmatch '=') { return }
    $parts = $_ -split '=', 2
    if ($parts.Length -eq 2) {
      [Environment]::SetEnvironmentVariable($parts[0].Trim(), $parts[1].Trim())
    }
  }
}

New-Item -ItemType Directory -Force -Path (Join-Path $Root "caddy/config"), (Join-Path $Root "caddy/data") | Out-Null
if (Test-Path (Join-Path $Root "caddy/Caddyfile") -PathType Container) {
  throw "caddy/Caddyfile is a directory. Remove it and rerun."
}
if (-not (Test-Path (Join-Path $Root "caddy/Caddyfile") -PathType Leaf)) {
  if (-not (Test-Path (Join-Path $Root "caddy/Caddyfile.template") -PathType Leaf)) {
    throw "caddy/Caddyfile is missing and caddy/Caddyfile.template was not found."
  }
  Write-Host "Creating caddy/Caddyfile from caddy/Caddyfile.template"
  Copy-Item -LiteralPath (Join-Path $Root "caddy/Caddyfile.template") -Destination (Join-Path $Root "caddy/Caddyfile")
}

function Invoke-PnpmInstall {
  param(
    [string]$Path
  )

  Push-Location $Path
  try {
    pnpm install
  } finally {
    Pop-Location
  }
}

function Test-BetterSqliteNative {
  param(
    [string]$Path
  )

  return [bool](Get-ChildItem -Path (Join-Path $Path "node_modules/.pnpm") -Recurse -Filter "better_sqlite3.node" -ErrorAction SilentlyContinue | Select-Object -First 1)
}

Write-Host "Installing backend dependencies"
$backendPath = Join-Path $Root "backend"
Push-Location $backendPath
try {
  pnpm install
  $env:CONSOLE_TARGET_ORIGIN = if ($env:CONSOLE_TARGET_ORIGIN_LOCAL) { $env:CONSOLE_TARGET_ORIGIN_LOCAL } else { "http://host.docker.internal:4200" }
  $env:CADDY_ADMIN_URL = if ($env:CADDY_ADMIN_URL_LOCAL) { $env:CADDY_ADMIN_URL_LOCAL } else { "http://localhost:2019" }
  $env:ROUTER_TARGET_HOST = if ($env:ROUTER_TARGET_HOST_LOCAL) { $env:ROUTER_TARGET_HOST_LOCAL } else { "http://localhost" }
  $env:DATABASE_URL = if ($env:DATABASE_URL_LOCAL) { $env:DATABASE_URL_LOCAL } else { "file:./switchyard.db" }
  $env:HEALTH_USE_CONTAINER_TARGETS = "false"

  $networkName = if ($env:DOCKER_NETWORK) { $env:DOCKER_NETWORK } else { "switchyard-net" }
  if (Get-Command docker -ErrorAction SilentlyContinue) {
    $null = docker network inspect $networkName 2>$null
    if ($LASTEXITCODE -ne 0) {
      Write-Host "Creating Docker network $networkName"
      docker network create $networkName | Out-Null
    } else {
      Write-Host "Docker network $networkName already exists"
    }
  } else {
    Write-Host "Docker CLI not found; skipping network creation"
  }

  Write-Host "Rebuilding backend native/tooling dependencies"
  pnpm rebuild better-sqlite3 @prisma/engines prisma
  Write-Host "Regenerating Prisma client"
  pnpm exec prisma generate
  if (-not (Test-BetterSqliteNative -Path $backendPath)) {
    Write-Host "better-sqlite3 native binding missing; forcing backend reinstall/rebuild"
    pnpm install --force
    pnpm rebuild better-sqlite3 @prisma/engines prisma
    pnpm exec prisma generate
  }

  if (Get-Command docker -ErrorAction SilentlyContinue) {
    Write-Host "Starting caddy service from docker-compose.yml"
    docker compose -f (Join-Path $Root "docker-compose.yml") up -d caddy
  } else {
    Write-Host "Docker CLI not found; skipping caddy startup"
  }

  Write-Host "Running backend bootstrap"
  pnpm run bootstrap
} finally {
  Pop-Location
}

Write-Host "Installing frontend dependencies"
Invoke-PnpmInstall -Path (Join-Path $Root "frontend")

Write-Host "Installing sample app dependencies"
Invoke-PnpmInstall -Path (Join-Path $Root "sample-app")

if (Get-Command docker -ErrorAction SilentlyContinue) {
  Write-Host "Building sample app image (switchyard-sample:latest)"
  Push-Location (Join-Path $Root "sample-app")
  try {
    docker build -t switchyard-sample .
  } finally {
    Pop-Location
  }
} else {
  Write-Host "Docker CLI not found; skipping sample image build"
}

Write-Host "Init complete. Start docker compose or individual processes when ready."
Write-Host "Open the console and complete first-run setup to create the initial admin account."
