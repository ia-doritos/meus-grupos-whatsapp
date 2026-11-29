@echo off
chcp 65001 >nul
title Meus Grupos - deixe esta janela aberta enquanto usa
cd /d "%~dp0app"
"%~dp0node\node.exe" src\server.js
if errorlevel 1 pause
