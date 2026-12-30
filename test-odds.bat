@echo off
title NBA Props Dash - odds test
cd /d "%~dp0"
set PY=python
where py >nul 2>nul && set PY=py -3
%PY% scripts\test_odds.py
echo.
pause
