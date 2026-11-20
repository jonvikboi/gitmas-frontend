$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

& ./apply-phase3.ps1
if ($LASTEXITCODE -ne 0) { throw 'Could not start Gitmas.' }

foreach ($name in 'KEYCLOAK_DB_PASSWORD', 'KEYCLOAK_CLIENT_SECRET', 'KEYCLOAK_ADMIN_PASSWORD') {
    if (-not (Select-String -LiteralPath '.env' -Pattern "^$name=" -Quiet)) {
        $value = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24))
        Add-Content -LiteralPath '.env' -Value "$name=$value"
    }
}

docker compose --profile keycloak up -d keycloak
if ($LASTEXITCODE -ne 0) { throw 'Could not start Keycloak.' }
docker compose exec -T proxy caddy reload --config /etc/caddy/Caddyfile
if ($LASTEXITCODE -ne 0) { throw 'Could not reload the proxy.' }

$ready = $false
for ($attempt = 0; $attempt -lt 60; $attempt++) {
    try {
        $metadata = Invoke-RestMethod -SkipCertificateCheck -TimeoutSec 8 -Uri 'https://localhost:8443/identity/realms/gitmas/.well-known/openid-configuration'
        if ($metadata.issuer -eq 'https://localhost:8443/identity/realms/gitmas') {
            $ready = $true
            break
        }
    } catch {
        Start-Sleep -Seconds 2
    }
}
if (-not $ready) { throw 'Keycloak did not become ready at the expected HTTPS address.' }

@'
INSERT INTO company_members (directory_id, subject_id, tenant, display_name, role)
VALUES
  ('c32fc6b6-a898-466c-be91-05af85b57ee8','8ea2b30c-498f-4beb-8b55-50930a516c73','demo','Primary Admin','admin'),
  ('c32fc6b6-a898-466c-be91-05af85b57ee8','50663b7e-9352-49e7-a8ee-66826809f19a','second','Second Viewer','viewer')
ON CONFLICT (directory_id, subject_id) DO NOTHING;
'@ | docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres
if ($LASTEXITCODE -ne 0) { throw 'Could not register the local sample memberships.' }

$envPath = Join-Path $PWD '.env'
$settings = [IO.File]::ReadAllLines($envPath) | Where-Object { $_ -notmatch '^AUTH_MODE=' }
[IO.File]::WriteAllLines($envPath, [string[]]($settings + 'AUTH_MODE=keycloak'))
docker compose up -d api
if ($LASTEXITCODE -ne 0) { throw 'Could not enable Keycloak sign-in.' }
docker compose --profile second-tenant up -d --build collector-second
if ($LASTEXITCODE -ne 0) { throw 'Could not start the second workspace collector.' }
