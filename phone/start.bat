@echo off
cd /d "%~dp0server"
set PYTHONUTF8=1
if not exist .venv\Scripts\python.exe (
  echo Preparing for the first run...
  python -m venv .venv || goto failed
  .venv\Scripts\python.exe -m pip install -r requirements.txt || goto failed
)
.venv\Scripts\python.exe server.py %*
pause
exit /b
:failed
echo.
echo Setup failed. Install Python 3.10 or later from https://www.python.org/ and try again.
rmdir /s /q .venv 2>nul
pause
exit /b 1
