@echo off
cd /d "%~dp0"
title ISP MAPS - Bright Gen-Z GIS Server
echo Menjalankan ISP MAPS di http://localhost:3005 ...
start "" http://localhost:3005

where node >nul 2>nul
if %ERRORLEVEL%==0 (
  node local-server.js
) else (
  set ELECTRON_RUN_AS_NODE=1
  if exist "C:\Users\barada indra sakti\AppData\Local\Programs\antigravity\Antigravity.exe" (
    "C:\Users\barada indra sakti\AppData\Local\Programs\antigravity\Antigravity.exe" local-server.js
  ) else (
    echo [ERROR] Node.js tidak ditemukan di PATH. Install Node.js atau jalankan dari environment yang memiliki Node.
  )
)
pause
