$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$EnvFile = Join-Path $Root ".env.public"
$BackendDir = Join-Path $Root "backend"
$WorkerDir = Join-Path $Root "cloudflare-worker"
$BinDir = Join-Path $Root "bin"

if (-not (Test-Path $EnvFile)) {
    throw "Missing .env.public! Copy .env.public.example to .env.public and fill in your Cloudflare Access & Tunnel settings."
}

# Load .env.public into process environment cleanly
Get-Content $EnvFile | ForEach-Object {
    $line = $_.Trim()
    if (-not $line -or $line.StartsWith("#")) { return }
    $idx = $line.IndexOf("=")
    if ($idx -gt 0) {
        $k = $line.Substring(0, $idx).Trim()
        $v = $line.Substring($idx + 1).Trim()
        [Environment]::SetEnvironmentVariable($k, $v, "Process")
    }
}

# FAIL-CLOSED operational guards: refuse to open tunnel if required security config is blank!
if ([string]::IsNullOrWhiteSpace($env:ACCESS_AUD) -or $env:ACCESS_AUD.StartsWith("PENDING_")) {
    throw "REFUSING TO START: ACCESS_AUD is empty in .env.public! Run .\activate-access-aud.ps1 -Aud '<YOUR_AUD>' first."
}
if ([string]::IsNullOrWhiteSpace($env:ACCESS_TEAM_DOMAIN) -or [string]::IsNullOrWhiteSpace($env:ALLOWED_EMAIL)) {
    throw "REFUSING TO START: ACCESS_TEAM_DOMAIN and ALLOWED_EMAIL must be configured in .env.public."
}
if ([string]::IsNullOrWhiteSpace($env:CLOUDFLARE_TUNNEL_ID)) {
    throw "REFUSING TO START: CLOUDFLARE_TUNNEL_ID must be configured in .env.public."
}

$TunnelId = $env:CLOUDFLARE_TUNNEL_ID.Trim()
$PublicUrl = if ($env:PUBLIC_URL) { $env:PUBLIC_URL.Trim() } else { "https://your-domain/research" }

$env:STACKS_REQUIRE_CF_ACCESS = "1"
$env:PATH = "$BinDir;$env:LOCALAPPDATA\agy\bin;$env:PATH"

Write-Host "Starting HARDENED Stacks & Referee origin on 127.0.0.1:8000 (Fail-Closed CF Access RS256 -> $env:ALLOWED_EMAIL)..." -ForegroundColor Green
$backendProc = Start-Process -FilePath "uv" `
    -ArgumentList "run", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000" `
    -WorkingDirectory $BackendDir `
    -PassThru -NoNewWindow

try {
    Start-Sleep -Seconds 2
    Write-Host "Starting private Cloudflare VPC Tunnel ($TunnelId) -> $PublicUrl ..." -ForegroundColor Cyan
    Set-Location $WorkerDir
    bunx wrangler tunnel run $TunnelId
} finally {
    Write-Host "Stopping local FastAPI origin..." -ForegroundColor Yellow
    if ($backendProc -and -not $backendProc.HasExited) {
        Stop-Process -Id $backendProc.Id -Force -ErrorAction SilentlyContinue
    }
}
