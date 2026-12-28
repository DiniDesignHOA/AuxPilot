#!/bin/sh
# Docker creates a missing ./config as root, and so may an older version. Hand over that folder and
# nothing else, then run the server as the user "node". This script is not writable for "node".
if [ "$(id -u)" = 0 ]; then
	find config -xdev ! -user node -exec chown -h node:node {} + || echo "[WARN]  Could not hand over the folder config."
	exec su-exec node node . "$@"
fi
exec node . "$@"
