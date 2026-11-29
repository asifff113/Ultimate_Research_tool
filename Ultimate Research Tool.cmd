@echo off
rem Double-click to open Ultimate Research Tool. This window is the app's engine: closing it stops the app.
title Ultimate Research Tool
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22.18 or newer is needed. Get it from https://nodejs.org and try again.
  pause
  exit /b 1
)
if not exist "packages\core\node_modules" (
  echo The app's parts are not installed yet. Open a terminal in this folder and run:  pnpm install
  pause
  exit /b 1
)
node packages\cli\src\main.ts app
if errorlevel 1 pause
