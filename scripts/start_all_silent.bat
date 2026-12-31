@echo off
if "%~1"=="" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0pulsedeck_ctl.ps1" -Action start-all
) else (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0pulsedeck_ctl.ps1" -Action start-all -AgentConfig "%~1"
)
