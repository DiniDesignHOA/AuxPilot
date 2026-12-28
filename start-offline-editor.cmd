@echo off
rem Starts AuxPilot for the offline software of a console on this computer. NOT FOR A SHOW: no real console can be reached.
rem "start-offline-editor.cmd --capture" also writes all OSC messages to offline\recordings, with the names of the show
title AuxPilot for the offline software - not for a show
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
node tools\start.js --offline-editor %*
