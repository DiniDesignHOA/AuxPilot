@echo off
rem Starts AuxPilot for real use. Everything else is in tools\start.js
title AuxPilot
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
	echo.
	echo AuxPilot needs Node.js, and it isn't installed on this computer.
	echo Download it at https://nodejs.org ^(version 22 or newer^), install it and start this file again.
	echo.
	pause
	exit /b 1
)
node tools\start.js
