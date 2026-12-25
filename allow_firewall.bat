@echo off
rem Lets devices in the same LAN reach the relay server (port 8013 only).
net session >nul 2>&1
if errorlevel 1 (
  echo Right-click this file and choose "Run as administrator".
  pause
  exit /b 1
)
netsh advfirewall firewall delete rule name="YT13 Revive" >nul 2>&1
netsh advfirewall firewall add rule name="YT13 Revive" dir=in action=allow protocol=TCP localport=8013 remoteip=localsubnet
netsh advfirewall firewall add rule name="YT13 Revive" dir=in action=allow protocol=UDP localport=8013 remoteip=localsubnet
echo To undo: netsh advfirewall firewall delete rule name="YT13 Revive"
pause
