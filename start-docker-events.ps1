$ErrorActionPreference = 'Stop'
$relayScript = Join-Path $PSScriptRoot 'docker_event_relay.py'
$running = Get-CimInstance Win32_Process -Filter "Name='python.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($relayScript) }
if ($running) {
    Write-Output 'Docker event relay is already running.'
    return
}

$python = (Get-Command python.exe -ErrorAction Stop).Source
$logs = Join-Path $PSScriptRoot '.gitmas-logs'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
$relay = Start-Process -FilePath $python -ArgumentList ('-u "' + $relayScript + '"') `
    -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $logs 'docker-events.log') `
    -RedirectStandardError (Join-Path $logs 'docker-events-error.log')
if ($relay.WaitForExit(1000)) { throw 'Docker event relay exited. See .gitmas-logs/docker-events-error.log.' }
Write-Output 'Docker event relay started in the background.'
