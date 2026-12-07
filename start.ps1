$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Join-Path $Root "backend"

# Localhost-only convenience launcher (NEVER used with cloudflared — tunneled traffic is STILL fail-closed!)
$env:STACKS_REQUIRE_CF_ACCESS = "0"
Write-Host "Starting Stacks & Referee (localhost-only mode on http://127.0.0.1:8000)..." -ForegroundColor Cyan
Write-Host "For public internet access behind Cloudflare Access Google Sign-In, run .\start-public-tunnel.ps1 instead." -ForegroundColor Yellow

Set-Location $BackendDir
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000
