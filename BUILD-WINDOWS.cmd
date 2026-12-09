@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Build-Windows.ps1"
if errorlevel 1 (
  echo.
  echo Build failed. Read the error above and docs\BUILDING.md.
  pause
  exit /b 1
)
echo.
pause

