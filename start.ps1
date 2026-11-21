$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
function Invoke-Compose {
    docker compose @args
    if ($LASTEXITCODE -ne 0) { throw 'Docker Compose command failed.' }
}
function New-RandomHex {
    param([int]$Bytes = 24)
    $buf = New-Object byte[] $Bytes
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($buf) } finally { $rng.Dispose() }
    ([BitConverter]::ToString($buf) -replace '-', '').ToLowerInvariant()
}
if (-not (Test-Path -LiteralPath '.env')) {
    $lines = foreach ($name in 'DB_PASSWORD', 'RUNTIME_PASSWORD', 'COLLECTOR_TOKEN', 'SOURCE_KEY', 'OPERATOR_PASSWORD') {
        $name + '=' + (New-RandomHex 24)
    }
    [IO.File]::WriteAllLines((Join-Path $PWD '.env'), [string[]]$lines)
}
Invoke-Compose up -d --build db api proxy
New-Item -ItemType Directory -Path '.gitmas-ca' -Force | Out-Null
for ($attempt = 0; $attempt -lt 20; $attempt++) {
    docker compose cp 'proxy:/data/caddy/pki/authorities/local/root.crt' '.gitmas-ca/root.crt' 2>$null
    if ($LASTEXITCODE -eq 0) { break }
    Start-Sleep -Seconds 1
}
if ($LASTEXITCODE -ne 0) { throw 'Could not obtain the local Caddy CA certificate.' }
Invoke-Compose up -d --build collector
