@echo off
rem Double-click to run Trend (production build) on Windows.
rem Pulls the market data the CSV is missing (last ~30 days from Yahoo) before starting.
rem Also builds the Chrome extension for TradingView into extension\dist (see extension\README.md).
rem Needs Node.js 20.9+; installs uv (which brings Python) on first run if it is missing.
setlocal
title Trend
cd /d "%~dp0"
set "PATH=%USERPROFILE%\.local\bin;%USERPROFILE%\.cargo\bin;%PATH%"

where uv >nul 2>nul
if errorlevel 1 (
  echo Trend needs 'uv' ^(it manages Python for the app^).
  choice /M "Install it now from astral.sh"
  if errorlevel 2 (
    echo See https://docs.astral.sh/uv/getting-started/installation/
    goto :fail
  )
  powershell -NoProfile -ExecutionPolicy ByPass -Command "irm https://astral.sh/uv/install.ps1 | iex" || goto :fail
  set "PATH=%USERPROFILE%\.local\bin;%PATH%"
)

where node >nul 2>nul
if errorlevel 1 (
  echo Trend needs Node.js 20.9 or newer.
  where winget >nul 2>nul
  if errorlevel 1 (
    echo Install the LTS version from https://nodejs.org, then double-click "Start Trend" again.
    start "" "https://nodejs.org/en/download"
    goto :fail
  )
  choice /M "Install it now with winget"
  if errorlevel 2 goto :fail
  winget install -e --id OpenJS.NodeJS.LTS || goto :fail
  echo.
  echo Node.js is installed. Close this window and double-click "Start Trend" again.
  goto :fail
)

uv run --project backend --no-dev --locked --quiet python launcher\launch.py %*
if errorlevel 1 goto :fail
exit /b 0

:fail
echo.
pause
exit /b 1
