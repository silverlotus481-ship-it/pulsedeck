@echo off
chcp 65001 >nul
echo [PulseDeck] Restarting Center Server only (agents and business services will NOT be affected)...
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^pythonw?\.exe$' -and $_.CommandLine -match 'server\.main' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
timeout /t 1 /nobreak >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0pulsedeck_ctl.ps1" -Action start-all -NoBrowser
echo Done.
timeout /t 2 >nul
