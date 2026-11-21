$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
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
foreach ($name in 'SECOND_COLLECTOR_TOKEN', 'SECOND_OPERATOR_PASSWORD', 'SECOND_SOURCE_KEY') {
    if (-not (Select-String -LiteralPath '.env' -Pattern "^$name=" -Quiet)) {
        Add-Content -LiteralPath '.env' -Value ($name + '=' + (New-RandomHex 24))
    }
}
docker compose up -d --wait db
if ($LASTEXITCODE -ne 0) { throw 'Database startup failed.' }
Get-Content -Raw -LiteralPath 'phase3.sql' | docker compose exec -T db psql -q -v ON_ERROR_STOP=1 -U postgres -d postgres
if ($LASTEXITCODE -ne 0) { throw 'Database migration failed.' }
& ./start.ps1
