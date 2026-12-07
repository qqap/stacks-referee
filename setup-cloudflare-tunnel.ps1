param(
    [string]$TunnelName = "stacks-research-win",
    [string]$Hostname = "research.example.com",
    [string]$AllowedEmail = "researcher@example.com"
)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Cloudflared = Join-Path $Root "bin\cloudflared.exe"

if (-not (Test-Path $Cloudflared)) {
    throw "cloudflared.exe not found at $Cloudflared — download the official Cloudflare cloudflared binary into bin\cloudflared.exe."
}

Write-Host "`n=== Step 1/4: Authenticate cloudflared with Cloudflare ($Hostname) ===" -ForegroundColor Cyan
if (-not (Test-Path "$env:USERPROFILE\.cloudflared\cert.pem")) {
    Write-Host "Opening browser to authorize Cloudflare zone..." -ForegroundColor Yellow
    & $Cloudflared tunnel login
    if ($LASTEXITCODE -ne 0) { throw "cloudflared tunnel login failed" }
} else {
    Write-Host "Found existing cert.pem at $env:USERPROFILE\.cloudflared\cert.pem" -ForegroundColor Green
}

Write-Host "`n=== Step 2/4: Create dedicated Named Tunnel ($TunnelName) ===" -ForegroundColor Cyan
$existing = & $Cloudflared tunnel list --output json | ConvertFrom-Json | Where-Object { $_.name -eq $TunnelName } | Select-Object -First 1
if (-not $existing) {
    & $Cloudflared tunnel create $TunnelName
    if ($LASTEXITCODE -ne 0) { throw "Failed to create tunnel $TunnelName" }
    $existing = & $Cloudflared tunnel list --output json | ConvertFrom-Json | Where-Object { $_.name -eq $TunnelName } | Select-Object -First 1
}
$TunnelId = $existing.id
$CredFile = "$env:USERPROFILE\.cloudflared\$TunnelId.json"
Write-Host "Tunnel ID: $TunnelId" -ForegroundColor Green

Write-Host "`n=== Step 3/4: Route DNS $Hostname -> $TunnelName ===" -ForegroundColor Cyan
& $Cloudflared tunnel route dns --overwrite-dns $TunnelName $Hostname
if ($LASTEXITCODE -ne 0) { throw "Failed to route DNS for $Hostname" }

Write-Host "`n=== Step 4/4: Write strict least-privilege tunnel-config.yml ===" -ForegroundColor Cyan
$ConfigPath = Join-Path $Root "tunnel-config.yml"
@"
tunnel: $TunnelId
credentials-file: $CredFile

ingress:
  - hostname: $Hostname
    service: http://127.0.0.1:8000
    originRequest:
      noTLSVerify: false
      connectTimeout: 10s
  - service: http_status:404
"@ | Set-Content -Path $ConfigPath -Encoding UTF8

if (-not (Test-Path (Join-Path $Root ".env.public"))) {
    Copy-Item (Join-Path $Root ".env.public.example") (Join-Path $Root ".env.public")
}

Write-Host "`nTunnel & DNS ready for https://$Hostname !" -ForegroundColor Green
Write-Host "NEXT (required for Zero Trust Google Sign-In):" -ForegroundColor Yellow
Write-Host "  1. Open https://one.dash.cloudflare.com -> Access -> Applications -> Add an application -> Self-hosted"
Write-Host "  2. Set application domain to $Hostname"
Write-Host "  3. Identity providers: Select ONLY Google (disable One-time PIN)"
Write-Host "  4. Policy: Allow -> Include Emails = $AllowedEmail ONLY"
Write-Host "  5. Copy the Application Audience (AUD) Tag + Tunnel ID ($TunnelId) into .env.public"
Write-Host "  6. Run: .\start-public-tunnel.ps1`n"
