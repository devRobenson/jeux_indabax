@echo off
REM Tunnel public Cloudflare pour INDABAX QUIZ
REM Garde cette fenetre ouverte pendant le concours.
REM L'URL https://xxx.trycloudflare.com s'affiche au demarrage : la noter et l'envoyer aux participants.
cd /d "%~dp0"
title INDABAX QUIZ - Tunnel Cloudflare
cloudflared.exe tunnel --url http://localhost:3000 --no-autoupdate
pause
