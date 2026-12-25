@echo off
rem Run this when videos stop playing. YouTube changes often and yt-dlp follows it.
cd /d "%~dp0server"
set PYTHONUTF8=1
if not exist .venv\Scripts\python.exe (
  echo Run start.bat first.
  pause
  exit /b 1
)
.venv\Scripts\python.exe -m pip install --upgrade -r requirements.txt
.venv\Scripts\python.exe check.py
pause
