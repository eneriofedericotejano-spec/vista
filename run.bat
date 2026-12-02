@echo off
cd /d "%~dp0"
title NETWATCH NOC - JavaScript Edition
where node >nul 2>nul
if errorlevel 1 (
 echo Node.js was not found. Install Node.js 18 or newer, then run this file again.
 pause
 exit /b 1
)
if not exist node_modules\express\package.json (
 echo Installing required package...
 call npm install
 if errorlevel 1 (echo Dependency installation failed.& pause & exit /b 1)
)
start "NETWATCH NOC" cmd /c "timeout /t 2 >nul & start http://127.0.0.1:5000"
node server.js
pause
