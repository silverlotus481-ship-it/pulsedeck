@echo off
if "%~1"=="" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0pulsedeck_ctl.ps1" -Action start-agent -Restart
) else (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0pulsedeck_ctl.ps1" -Action start-agent -AgentConfig "%~1" -Restart
)
