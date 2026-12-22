@echo off
title CAPlayground (from source)
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Install the LTS version, 22.5 or newer, from https://nodejs.org and run this again.& pause & exit /b 1)
node scripts\windows\run-from-source.js
if errorlevel 1 pause
