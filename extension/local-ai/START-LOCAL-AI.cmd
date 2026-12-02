@echo off
setlocal
cd /d "%~dp0"
echo Xiaobaobao local AI - manual launcher
set /p XB_EXTENSION_ID=Paste your 32-letter Chrome extension ID: 
node server.mjs --extension-id "%XB_EXTENSION_ID%"
pause
