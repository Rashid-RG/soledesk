@echo off
cd /d "%~dp0"
node scripts/admin.mjs --open
if errorlevel 1 pause
