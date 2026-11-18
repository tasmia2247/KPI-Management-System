@echo off
rem Stops the KPI web app, API and database.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-kpi.ps1" %*
if errorlevel 1 pause
