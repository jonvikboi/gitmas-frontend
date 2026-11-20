@echo off
powershell.exe -NoProfile -File "%~dp0windows-health-app.ps1"
if errorlevel 1 pause
