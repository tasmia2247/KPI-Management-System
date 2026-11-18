@echo off
rem Double-click this file, or run .\start-kpi.cmd in a terminal, to start the KPI system.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-kpi.ps1" %*
if errorlevel 1 pause
