param(
    [Parameter(Mandatory)][ValidateSet('Grant', 'Revoke')][string]$Action,
    [Parameter(Mandatory)][guid]$DirectoryId,
    [Parameter(Mandatory)][guid]$ObjectId,
    [ValidatePattern('^[a-z0-9][a-z0-9-]{0,59}$')][string]$Workspace = 'demo',
    [ValidateSet('admin', 'operator', 'viewer')][string]$Role = 'viewer',
    [ValidateLength(1, 120)][string]$DisplayName
)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    if ($Action -eq 'Grant') {
        if ([string]::IsNullOrWhiteSpace($DisplayName)) { throw 'DisplayName is required for Grant.' }
        $sql = @'
BEGIN;
INSERT INTO company_members (directory_id, subject_id, tenant, display_name, role)
VALUES (:'directory', :'object', :'workspace', :'name', :'role')
ON CONFLICT (directory_id, subject_id) DO UPDATE SET
    tenant = EXCLUDED.tenant, display_name = EXCLUDED.display_name, role = EXCLUDED.role, active = true;
DELETE FROM company_sessions WHERE directory_id = :'directory' AND subject_id = :'object';
COMMIT;
'@
    } else {
        $sql = @'
BEGIN;
UPDATE company_members SET active = false
WHERE directory_id = :'directory' AND subject_id = :'object';
DELETE FROM company_sessions
WHERE directory_id = :'directory' AND subject_id = :'object';
COMMIT;
'@
    }
    $sql | docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres `
        -v "directory=$DirectoryId" -v "object=$ObjectId" -v "workspace=$Workspace" `
        -v "name=$DisplayName" -v "role=$Role"
    if ($LASTEXITCODE -ne 0) { throw 'Membership update failed.' }
} finally {
    Pop-Location
}
