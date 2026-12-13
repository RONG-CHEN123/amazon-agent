@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\scripts\Start-Agent.ps1" -Role ads
if errorlevel 1 pause
