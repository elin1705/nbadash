@echo off
rem Run by Windows Task Scheduler. Same as update.bat, but never waits for a key press or a login prompt.
title NBA Props Dash - automatic update
cd /d "%~dp0.."
set GIT_TERMINAL_PROMPT=0
set GCM_INTERACTIVE=never
echo Updating NBA Props Dash. This window closes by itself in a few minutes.
echo ==== %date% %time% ==== > auto-update.log
call update.bat auto >> auto-update.log 2>&1
exit /b %errorlevel%
