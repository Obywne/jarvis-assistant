@echo off
title JARVIS Agent
cd /d "%~dp0"
:loop
node agent.js
rem Code 3 : un autre agent tourne deja, inutile de relancer.
if %errorlevel%==3 exit
echo Agent arrete, redemarrage dans 10 secondes...
timeout /t 10 /nobreak >nul
goto loop
