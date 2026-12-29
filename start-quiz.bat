@echo off
REM Demarre le serveur INDABAX QUIZ (garder cette fenetre ouverte pendant le concours)
cd /d "%~dp0"
title INDABAX QUIZ - Serveur
echo Demarrage du serveur INDABAX QUIZ...
node src\server.js
pause
