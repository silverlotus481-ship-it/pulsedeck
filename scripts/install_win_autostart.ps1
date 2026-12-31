<#
.SYNOPSIS
  在 Windows 主机注册“当前用户登录时静默自启”计划任务。
  使用用户交互桌面会话 (Interactive)，规避 Windows Service Session 0 隔离，兼容影刀 RPA 与桌面脚本。

.EXAMPLE
  # 在中心端主机同时注册 Server 和本机 Agent 自启：
  .\scripts\install_win_autostart.ps1 -Role both -AgentConfig "configs\agent-local.yaml"

  # 在被监控 Windows 主机仅注册 Agent 自启：
  .\scripts\install_win_autostart.ps1 -Role agent -AgentConfig "configs\agent-windows.yaml"

  # 卸载自启任务：
  .\scripts\install_win_autostart.ps1 -Uninstall
#>
param(
    [ValidateSet("agent", "server", "both")]
    [string]$Role = "agent",
    [string]$AgentConfig = "configs\agent-local.yaml",
    [string]$ServerConfig = "configs\server.yaml",
    [switch]$Uninstall
)

$ErrorActionPreference = "Stop"
$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$PythonW = Join-Path $ProjectRoot ".venv\Scripts\pythonw.exe"
if (-not (Test-Path $PythonW)) {
    $cmd = Get-Command pythonw.exe -ErrorAction SilentlyContinue
    if ($cmd) { $PythonW = $cmd.Source } else { $PythonW = (Get-Command python.exe).Source }
}

$CurrentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name

function Unregister-IfExists([string]$TaskName) {
    $existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($existing) {
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
        Write-Host "[OK] Removed scheduled task: $TaskName" -ForegroundColor Yellow
    }
}

if ($Uninstall) {
    Unregister-IfExists "PulseDeck-Server"
    Unregister-IfExists "PulseDeck-Agent"
    exit 0
}

function Register-InteractiveTask([string]$TaskName, [string]$Arguments) {
    Unregister-IfExists $TaskName
    $action = New-ScheduledTaskAction -Execute $PythonW -Argument $Arguments -WorkingDirectory $ProjectRoot
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $CurrentUser
    $principal = New-ScheduledTaskPrincipal -UserId $CurrentUser -LogonType Interactive -RunLevel Highest
    $settings = New-ScheduledTaskSettingsSet `
        -AllowStartIfOnBatteries `
        -DontStopIfGoingOnBatteries `
        -ExecutionTimeLimit (New-TimeSpan -Days 3650) `
        -RestartCount 999 `
        -RestartInterval (New-TimeSpan -Minutes 1)

    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings | Out-Null
    Write-Host "[OK] Registered interactive autostart task: $TaskName ($Arguments)" -ForegroundColor Green
}

if ($Role -eq "server" -or $Role -eq "both") {
    $srvCfgPath = (Resolve-Path (Join-Path $ProjectRoot $ServerConfig)).Path
    Register-InteractiveTask "PulseDeck-Server" "-m server.main --config `"$srvCfgPath`""
}

if ($Role -eq "agent" -or $Role -eq "both") {
    $agtCfgPath = (Resolve-Path (Join-Path $ProjectRoot $AgentConfig)).Path
    Register-InteractiveTask "PulseDeck-Agent" "-m agent.main --config `"$agtCfgPath`""
}

Write-Host "`nDone! You can also trigger them via Task Scheduler or run scripts\start_all_silent.bat." -ForegroundColor Cyan
