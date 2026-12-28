#!/bin/bash
# Starts AuxPilot for real use. Everything else is in tools/start.js
cd "$(dirname "$0")" || exit 1
# where the installer of Node.js and Homebrew put it
PATH="$PATH:/usr/local/bin:/opt/homebrew/bin"
if ! command -v node >/dev/null 2>&1; then
	echo
	echo "AuxPilot needs Node.js, and it isn't installed on this computer."
	echo "Download it at https://nodejs.org (version 22 or newer), install it and start this file again."
	echo
	exit 1
fi
exec node tools/start.js
