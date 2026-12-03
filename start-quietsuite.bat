@echo off
title QuietSuite.all — Offline Studio
echo Starting QuietSuite.all on http://127.0.0.1:8085 ...
cd /d "%~dp0backend"
start "" cmd /c "timeout /t 3 /nobreak >nul && start http://127.0.0.1:8085"
if exist "target\omnistudio-pwa-backend-1.0.0.jar" (
    java -jar "target\omnistudio-pwa-backend-1.0.0.jar"
) else (
    call mvnw.cmd spring-boot:run
)
pause
