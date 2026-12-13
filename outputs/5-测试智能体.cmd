@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\scripts\Start-Agent.ps1" -Role tester
if errorlevel 1 pause
