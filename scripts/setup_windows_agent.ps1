param(
    [string]$AgentConfig = ""
)

$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $Root

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  PulseDeck Windows Agent 一键安装与启动" -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host ""

$pyCmd = Get-Command python -ErrorAction SilentlyContinue
if (-not $pyCmd) {
    $pyCmd = Get-Command py -ErrorAction SilentlyContinue
}
if (-not $pyCmd) {
    Write-Host "[错误] 未检测到 Python 3，请先确认已安装 Python 并加入 PATH！" -ForegroundColor Red
    exit 1
}
$pyExe = $pyCmd.Source
Write-Host "[信息] 使用 Python: $pyExe" -ForegroundColor Gray

# Locate agent config if not passed explicitly
if (-not $AgentConfig) {
    $found = Get-ChildItem -Path (Join-Path $Root "configs") -Filter "agent-*.yaml" -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -notlike "*.example.*" } |
        Select-Object -First 1
    if ($found) {
        $AgentConfig = "configs\$($found.Name)"
    } else {
        Write-Host "[错误] 未在 configs\ 下找到 agent-*.yaml，请先参考 configs\agent-windows.example.yaml 创建配置文件！" -ForegroundColor Red
        exit 1
    }
}
Write-Host "[信息] 使用配置: $AgentConfig" -ForegroundColor Gray

$venvPy = Join-Path $Root ".venv\Scripts\python.exe"
$venvPip = Join-Path $Root ".venv\Scripts\pip.exe"

if (-not (Test-Path $venvPy)) {
    Write-Host "[1/3] 正在创建隔离虚拟环境 .venv ..." -ForegroundColor Yellow
    if ($pyExe -match '\\py\.exe$') {
        & $pyExe -3 -m venv .venv
    } else {
        & $pyExe -m venv .venv
    }
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[错误] 创建虚拟环境失败！" -ForegroundColor Red
        exit 1
    }
} else {
    Write-Host "[1/3] 已检测到 .venv，跳过创建。" -ForegroundColor Green
}

Write-Host "[2/3] 正在安装 3 个轻量依赖 (websockets / psutil / pyyaml)..." -ForegroundColor Yellow
& $venvPip install -r requirements-agent.txt -i https://pypi.tuna.tsinghua.edu.cn/simple --quiet
if ($LASTEXITCODE -ne 0) {
    Write-Host "[提示] 清华源失败，切换默认源重试..." -ForegroundColor Yellow
    & $venvPip install -r requirements-agent.txt
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[错误] 依赖安装失败，请检查网络！" -ForegroundColor Red
        exit 1
    }
}

Write-Host "[3/3] 正在无黑框静默启动 Agent ..." -ForegroundColor Yellow
& (Join-Path $PSScriptRoot "pulsedeck_ctl.ps1") -Action start-agent -AgentConfig $AgentConfig -Restart

Write-Host ""
Write-Host "==================================================" -ForegroundColor Green
Write-Host "  完成！Agent 已在后台静默运行（无黑框）。" -ForegroundColor Green
Write-Host "  请打开中心端 Web 控制台查看节点上线！" -ForegroundColor Green
Write-Host "==================================================" -ForegroundColor Green
Write-Host ""

$ans = Read-Host "是否顺便注册“用户登录时静默自启”(兼容影刀RPA)？[Y/N]"
if ($ans -match '^[Yy]') {
    & (Join-Path $PSScriptRoot "install_win_autostart.ps1") -Role agent -AgentConfig $AgentConfig
}
