@echo off
chcp 65001 >nul
cd /d "%~dp0.."

set "PY=.venv\Scripts\python.exe"
if not exist "%PY%" set "PY=python"

set "CFG=%~1"
if "%CFG%"=="" set "CFG=configs\agent-local.yaml"

echo [PulseDeck] Starting Agent with %CFG% ...
"%PY%" -m agent.main --config "%CFG%"
