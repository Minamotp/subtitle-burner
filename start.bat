@echo off
chcp 65001 >nul
cd /d "%~dp0"
if exist "dist\字幕烧录工坊\字幕烧录工坊.exe" (
  start "" "dist\字幕烧录工坊\字幕烧录工坊.exe"
  exit /b 0
)
echo Starting Subtitle Burner Web Mode at http://127.0.0.1:3456 ...
start "" http://127.0.0.1:3456
node server.js
pause
