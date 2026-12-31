@echo off
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0pulsedeck_ctl.ps1" -Action stop-all
timeout /t 2 >nul
