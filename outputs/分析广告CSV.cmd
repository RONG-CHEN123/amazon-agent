@echo off
powershell.exe -NoProfile -STA -ExecutionPolicy RemoteSigned -File "%~dp0..\scripts\Open-AdsCsv.ps1"
if errorlevel 1 pause
