param(
  [string]$ComposeFile = "docker-compose.yml",
  [string]$ComposeExecutable = "",
  [string[]]$ComposePrefixArgs = @()
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if (-not $ComposeExecutable) {
  if (Get-Command docker -ErrorAction SilentlyContinue) {
    $ComposeExecutable = "docker"
    $ComposePrefixArgs = @("compose")
  } elseif (Get-Command docker-compose -ErrorAction SilentlyContinue) {
    $ComposeExecutable = "docker-compose"
    $ComposePrefixArgs = @()
  } else {
    throw "Neither 'docker' nor 'docker-compose' was found on PATH."
  }
}

function Invoke-Compose {
  param (
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$Args
  )

  $argList = @()
  if (Test-Path $ComposeFile) {
    $argList += @("-f", $ComposeFile)
  }
  $argList += $Args
  $fullArgs = @($ComposePrefixArgs + $argList)
  Write-Host ">> $ComposeExecutable $($fullArgs -join ' ')"
  & $ComposeExecutable $fullArgs
}

Write-Host "Preparing local bind-mount paths"
New-Item -ItemType Directory -Force -Path "backend", "caddy/config", "caddy/data" | Out-Null
if (Test-Path "backend/switchyard.db" -PathType Container) {
  throw "backend/switchyard.db is a directory. Remove it and rerun."
}
if (-not (Test-Path "backend/switchyard.db")) {
  New-Item -ItemType File -Path "backend/switchyard.db" | Out-Null
}

Write-Host "Ensuring Caddy admin endpoint is running"
Invoke-Compose up "--detach" caddy

Write-Host "Running backend bootstrap"
Invoke-Compose run --rm --use-aliases --entrypoint node switchyard dist/scripts/bootstrapSystem.js

Write-Host "Done. Bring up the stack with 'docker compose up -d'."
Write-Host "After the stack is up, open the console and complete first-run setup to create the initial admin account."
