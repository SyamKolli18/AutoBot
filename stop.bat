@echo off
cd /d "%~dp0"
if not exist "backend\.venv\Scripts\python.exe" (
  echo VictorFlow is not installed here.
  exit /b 0
)
"backend\.venv\Scripts\python.exe" scripts\serve.py --stop
