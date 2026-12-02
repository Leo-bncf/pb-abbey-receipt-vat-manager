@echo off
rem Relie le scanner a l'app PB Abbey / Carnas (aucun droit administrateur necessaire).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
pause
