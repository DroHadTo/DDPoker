@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Please install Node.js 24 or newer first.
  pause
  exit /b 1
)
set "HOST=127.0.0.1"
set "PORT=4173"
echo Open http://127.0.0.1:4173 in your browser. Keep this window open to play.
node server.js
if errorlevel 1 pause
endlocal
