<#
.SYNOPSIS
  只读扫描本机当前监听端口的常见开发/Web服务进程（Python/Node/Java/Go/exe），
  方便复制到 PulseDeck 网页端配置纳管服务。
#>
Write-Host "=== 当前本机监听中的常见 Web / CMD 服务 ===" -ForegroundColor Cyan
$listeners = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
    Where-Object { $_.LocalPort -ge 80 -and $_.LocalPort -lt 49152 -and $_.OwningProcess -gt 4 } |
    Sort-Object LocalPort

$byPid = @{}
foreach ($c in $listeners) {
    if (-not $byPid.ContainsKey($c.OwningProcess)) {
        $byPid[$c.OwningProcess] = @()
    }
    if ($byPid[$c.OwningProcess] -notcontains $c.LocalPort) {
        $byPid[$c.OwningProcess] += $c.LocalPort
    }
}

foreach ($pidKey in ($byPid.Keys | Sort-Object)) {
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$pidKey" -ErrorAction SilentlyContinue
    if (-not $proc) { continue }
    if ($proc.Name -match '^(svchost|System|lsass|services|wininit|spoolsv|MsMpEng|Search|Memory)') { continue }
    $ports = ($byPid[$pidKey] | Sort-Object) -join ", "
    Write-Host ("PID {0,-6} | 端口: {1,-16} | 进程: {2}" -f $pidKey, $ports, $proc.Name) -ForegroundColor Yellow
    if ($proc.CommandLine) {
        Write-Host ("           命令: {0}" -f $proc.CommandLine) -ForegroundColor Gray
    }
}

$dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
if ($dockerCmd) {
    Write-Host "`n=== 当前本机 Docker 容器 ===" -ForegroundColor Cyan
    docker ps -a --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}\t{{.Image}}"
}

Write-Host "`n扫描完毕。" -ForegroundColor Green
