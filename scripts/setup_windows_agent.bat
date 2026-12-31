@echo off
if "%~1"=="" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup_windows_agent.ps1"
) else (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup_windows_agent.ps1" -AgentConfig "%~1"
)
pause
