@echo off
rem Lets devices in the same LAN reach the NetPhone server (port 8020 only).
net session >nul 2>&1
if errorlevel 1 (
  echo Right-click this file and choose "Run as administrator".
  pause
  exit /b 1
)
netsh advfirewall firewall delete rule name="NetPhone" >nul 2>&1
netsh advfirewall firewall add rule name="NetPhone" dir=in action=allow protocol=TCP localport=8020 remoteip=localsubnet
netsh advfirewall firewall add rule name="NetPhone" dir=in action=allow protocol=UDP localport=8020 remoteip=localsubnet
echo To undo: netsh advfirewall firewall delete rule name="NetPhone"
pause
