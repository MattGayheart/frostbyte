@echo off
rem Starts FrostByte on Windows. Double-click this file, or run it in a terminal.
rem
rem It runs start.ps1 for you. Windows blocks PowerShell scripts on many PCs;
rem this lets just this one script run, without changing any Windows setting.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1" %*

rem If something went wrong, keep the window open so the message can be read.
if errorlevel 1 pause
