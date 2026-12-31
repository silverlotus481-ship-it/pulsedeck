param(
    [ValidateSet("start-all", "start-agent", "stop-all", "status")]
    [string]$Action = "start-all",
    [string]$ServerConfig = "configs\server.yaml",
    [string]$AgentConfig = "",
    [switch]$Restart,
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$PythonW = Join-Path $ProjectRoot ".venv\Scripts\pythonw.exe"
if (-not (Test-Path $PythonW)) {
    $cmd = Get-Command pythonw.exe -ErrorAction SilentlyContinue
    if ($cmd) { $PythonW = $cmd.Source } else { $PythonW = (Get-Command python.exe).Source }
}

function Resolve-AgentConfig([string]$Requested) {
    if ($Requested) {
        $p = if ([System.IO.Path]::IsPathRooted($Requested)) { $Requested } else { Join-Path $ProjectRoot $Requested }
        if (Test-Path $p) { return $p }
        throw "Agent config not found: $p"
    }
    $cfgDir = Join-Path $ProjectRoot "configs"
    $candidates = @()
    $exact = Join-Path $cfgDir "agent-local.yaml"
    if (Test-Path $exact) { return $exact }
    $candidates += Get-ChildItem -Path $cfgDir -Filter "agent-local-*.yaml" -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike "*.example.*" }
    $candidates += Get-ChildItem -Path $cfgDir -Filter "agent-*.yaml" -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike "*.example.*" }
    if ($candidates.Count -gt 0) {
        return $candidates[0].FullName
    }
    throw "No agent config found in $cfgDir. Copy configs\agent-windows.example.yaml to configs\agent-local.yaml first."
}

function Get-ServerPort([string]$CfgPath) {
    if (Test-Path $CfgPath) {
        $m = Select-String -Path $CfgPath -Pattern '^\s*port\s*:\s*(\d+)' | Select-Object -First 1
        if ($m) { return [int]$m.Matches[0].Groups[1].Value }
    }
    return 8787
}

function Get-LocalLanIp {
    try {
        $sock = New-Object System.Net.Sockets.Socket([System.Net.Sockets.AddressFamily]::InterNetwork, [System.Net.Sockets.SocketType]::Dgram, [System.Net.Sockets.ProtocolType]::Udp)
        $sock.Connect("192.168.0.1", 80)
        $ip = ([System.Net.IPEndPoint]$sock.LocalEndPoint).Address.ToString()
        $sock.Close()
        if ($ip -and $ip -ne "0.0.0.0") { return $ip }
    } catch {}
    return "127.0.0.1"
}

function Get-PulseDeckProcs([string]$Pattern) {
    Get-CimInstance Win32_Process | Where-Object {
        $_.Name -match '^pythonw?\.exe$' -and $_.CommandLine -match $Pattern
    }
}

function Start-ServerIfNeeded {
    $existing = Get-PulseDeckProcs 'server\.main'
    if ($existing) {
        Write-Host "[PulseDeck] Server already running (PID: $($existing.ProcessId -join ', '))"
        return
    }
    $cfgPath = Join-Path $ProjectRoot $ServerConfig
    if (-not (Test-Path $cfgPath)) {
        throw "Server config not found: $cfgPath. Copy configs\server.example.yaml to configs\server.yaml first."
    }
    Start-Process -FilePath $PythonW `
        -ArgumentList @("-m", "server.main", "--config", "`"$cfgPath`"") `
        -WorkingDirectory $ProjectRoot `
        -WindowStyle Hidden
    Write-Host "[PulseDeck] Started Center Server silently."
}

function Start-AgentIfNeeded([bool]$ForceRestart = $false) {
    $existing = Get-PulseDeckProcs 'agent\.main'
    if ($existing) {
        if (-not $ForceRestart) {
            Write-Host "[PulseDeck] Agent already running (PID: $($existing.ProcessId -join ', '))"
            return
        }
        foreach ($p in $existing) {
            Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
        }
        Start-Sleep -Milliseconds 600
        Write-Host "[PulseDeck] Stopped previous Agent, restarting..."
    }
    $cfgPath = Resolve-AgentConfig $AgentConfig
    Start-Process -FilePath $PythonW `
        -ArgumentList @("-m", "agent.main", "--config", "`"$cfgPath`"") `
        -WorkingDirectory $ProjectRoot `
        -WindowStyle Hidden
    Write-Host "[PulseDeck] Started Agent silently ($cfgPath)."
}

function Wait-ServerReady([int]$Port) {
    $deadline = (Get-Date).AddSeconds(8)
    while ((Get-Date) -lt $deadline) {
        try {
            $tcp = New-Object System.Net.Sockets.TcpClient
            $ar = $tcp.BeginConnect("127.0.0.1", $Port, $null, $null)
            if ($ar.AsyncWaitHandle.WaitOne(300) -and $tcp.Connected) {
                $tcp.Close()
                return $true
            }
            $tcp.Close()
        } catch {}
        Start-Sleep -Milliseconds 250
    }
    return $false
}

switch ($Action) {
    "start-all" {
        $srvCfgPath = Join-Path $ProjectRoot $ServerConfig
        $port = Get-ServerPort $srvCfgPath
        Start-ServerIfNeeded
        $ready = Wait-ServerReady $port
        Start-AgentIfNeeded
        if (-not $NoBrowser) {
            $lanIp = Get-LocalLanIp
            Start-Process "http://${lanIp}:${port}"
        }
        if (-not $ready) {
            Write-Host "[PulseDeck] Warning: port $port did not answer within 8s. Check logs\server-runtime.log"
        }
    }
    "start-agent" {
        Start-AgentIfNeeded -ForceRestart:$Restart
    }
    "stop-all" {
        $procs = Get-PulseDeckProcs '(server\.main|agent\.main)'
        if (-not $procs) {
            Write-Host "[PulseDeck] No running PulseDeck Server or Agent found."
        } else {
            foreach ($p in $procs) {
                Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
                Write-Host "[PulseDeck] Stopped PID $($p.ProcessId) ($($p.Name))"
            }
        }
    }
    "status" {
        $procs = Get-PulseDeckProcs '(server\.main|agent\.main)'
        if (-not $procs) {
            Write-Host "[PulseDeck] Not running."
        } else {
            $procs | Select-Object ProcessId, Name, CommandLine | Format-Table -AutoSize
        }
    }
}
