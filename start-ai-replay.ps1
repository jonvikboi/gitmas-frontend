$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
@"
import hashlib
import hmac
from pathlib import Path

settings = dict(line.split("=", 1) for line in Path(".env").read_text(encoding="utf-8-sig").splitlines()
                if "=" in line and not line.startswith("#"))
key = settings["SOURCE_KEY"].strip().strip('"').strip("'").encode()

def pseudonym(name):
    return hmac.new(key, name.encode(), hashlib.sha256).hexdigest()[:32]

gateway = pseudonym("fixture-gateway.internal")
for local_name, display_name in (("fixture-orders", "Orders app"), ("fixture-inventory", "Inventory app")):
    source = pseudonym(local_name)
    print(f"INSERT INTO source_dependencies VALUES ('demo','{source}','{gateway}','{display_name}') ON CONFLICT DO NOTHING;")
"@ | python - | docker compose exec -T db psql -q -v ON_ERROR_STOP=1 -U postgres -d postgres
if ($LASTEXITCODE -ne 0) { throw 'Could not configure demo dependencies.' }
try {
    $env:COLLECTOR_MODE = 'replay'
    docker compose up -d --force-recreate collector
    if ($LASTEXITCODE -ne 0) { throw 'Could not start replay.' }
    Write-Output 'Replay is running. It will return to live mode in 60 seconds.'
    Start-Sleep -Seconds 60
} finally {
    $env:COLLECTOR_MODE = 'live'
    docker compose up -d collector
    if ($LASTEXITCODE -ne 0) { throw 'Could not restore live mode.' }
    Write-Output 'Live collection restored.'
}
