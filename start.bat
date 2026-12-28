@echo off
cd /d "%~dp0"
if not exist "backend\.venv\Scripts\python.exe" goto setup
if not exist "frontend\dist\index.html" goto setup
if not exist ".env" goto setup
goto run
:setup
echo First start: installing VictorFlow. This needs the internet.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup.ps1"
if errorlevel 1 goto failed
:run
"backend\.venv\Scripts\python.exe" scripts\serve.py --open
if errorlevel 1 goto failed
exit /b 0
:failed
echo.
echo VictorFlow did not start. The message above says why.
pause
exit /b 1
