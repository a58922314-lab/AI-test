@echo off
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 20 or later is required. https://nodejs.org/
  pause
  exit /b 1
)
node -e "if (!(Number(process.versions.node.split('.')[0]) >= 20)) process.exit(1)"
if errorlevel 1 (
  echo Please update Node.js to version 20 or later.
  pause
  exit /b 1
)
echo Starting AI Command Center V4.0...
echo Install Ollama and pull a local model if the dashboard reports it is unavailable.
node server.js --open
if errorlevel 1 pause
