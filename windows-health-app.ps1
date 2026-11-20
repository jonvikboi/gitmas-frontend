param(
    [ipaddress]$BindAddress
)

$ErrorActionPreference = 'Stop'
if (-not $BindAddress) {
    $wifi = Get-NetIPConfiguration | Where-Object {
        $_.NetAdapter.NdisPhysicalMedium -in @(1, 9) -and $_.IPv4DefaultGateway -and $_.IPv4Address
    } | Select-Object -First 1
    if (-not $wifi) {
        throw 'Connect to Wi-Fi, or run this script with -BindAddress and your Wi-Fi IPv4 address.'
    }
    $BindAddress = [ipaddress]$wifi.IPv4Address[0].IPAddress
}

$listener = [System.Net.Sockets.TcpListener]::new($BindAddress, 8787)
$listener.Start()
$url = "http://${BindAddress}:8787/health"
Write-Host $url
try {
    Set-Clipboard -Value $url -ErrorAction Stop
    Write-Host 'URL copied. Paste it into Gitmas under Systems > Monitored app.'
} catch {
    Write-Host 'Copy the URL above and paste it into Gitmas under Systems > Monitored app.'
}
Write-Host 'Keep this window open. Press Ctrl+C to stop the app.'
$lastGitmasCheck = $null
try {
    while ($true) {
        if (-not $listener.Pending()) {
            Start-Sleep -Milliseconds 100
            continue
        }
        $client = $listener.AcceptTcpClient()
        try {
            $client.ReceiveTimeout = 1000
            $client.SendTimeout = 1000
            $stream = $client.GetStream()
            $buffer = [byte[]]::new(4096)
            $read = $stream.Read($buffer, 0, $buffer.Length)
            $request = [Text.Encoding]::ASCII.GetString($buffer, 0, $read)
            if ($request -match '^GET /health HTTP/1\.[01]') {
                $response = "HTTP/1.1 200 OK`r`nContent-Length: 2`r`nConnection: close`r`n`r`nOK"
            } else {
                $response = "HTTP/1.1 404 Not Found`r`nContent-Length: 0`r`nConnection: close`r`n`r`n"
            }
            $bytes = [Text.Encoding]::ASCII.GetBytes($response)
            $stream.Write($bytes, 0, $bytes.Length)
            if ($request -match '(?im)^X-Gitmas-Health-Check: 1\r?$' -and $response.StartsWith('HTTP/1.1 200 ')) {
                $now = [DateTime]::UtcNow
                if (-not $lastGitmasCheck -or ($now - $lastGitmasCheck).TotalSeconds -ge 15) {
                    Write-Host 'Gitmas connected. This app is being monitored.' -ForegroundColor Green
                }
                $lastGitmasCheck = $now
            }
        } catch [System.IO.IOException] {
            # A disconnected or slow client must not stop the sample app.
        } finally {
            $client.Dispose()
        }
    }
} finally {
    $listener.Stop()
}
