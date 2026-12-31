@echo off
chcp 65001 >nul
cd /d "%~dp0.."

set "PY=.venv\Scripts\python.exe"
if not exist "%PY%" set "PY=python"

set "CFG=%~1"
if "%CFG%"=="" set "CFG=configs\server.yaml"

echo [PulseDeck] Starting Center Server with %CFG% ...
"%PY%" -m server.main --config "%CFG%"
