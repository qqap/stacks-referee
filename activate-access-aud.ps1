param(
    [Parameter(Mandatory = $true)]
    [string]$Aud
)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$EnvFile = Join-Path $Root ".env.public"
$WorkerDir = Join-Path $Root "cloudflare-worker"

$cleanAud = $Aud.Trim()
if ($cleanAud.Length -lt 32) {
    throw "AUD tag looks too short — copy the full 64-char Application Audience (AUD) Tag from Cloudflare Zero Trust Access."
}

# 1. Update local .env.public cleanly
$lines = Get-Content $EnvFile
$updated = $false
$out = foreach ($l in $lines) {
    if ($l -match "^ACCESS_AUD=") {
        $updated = $true
        "ACCESS_AUD=$cleanAud"
    } else {
        $l
    }
}
if (-not $updated) { $out += "ACCESS_AUD=$cleanAud" }
$out | Set-Content -Path $EnvFile -Encoding UTF8

# 2. Upload ACCESS_AUD as encrypted Cloudflare Worker secret on stacks-research
Set-Location $WorkerDir
$cleanAud | bunx wrangler secret put ACCESS_AUD
if ($LASTEXITCODE -ne 0) { throw "Failed to upload ACCESS_AUD secret to Worker" }

Write-Host "`nACCESS_AUD activated on BOTH Cloudflare Edge Worker and local origin (.env.public)!" -ForegroundColor Green
Write-Host "Now run: .\start-public-tunnel.ps1" -ForegroundColor Cyan
