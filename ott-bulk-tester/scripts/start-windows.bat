@echo off
cd /d "%~dp0\.."
if not exist node_modules (
  echo Installing packages, first time only...
  call npm install
  call npx playwright install chrome
)
start "" http://localhost:8080
node scripts\launch.js
pause
