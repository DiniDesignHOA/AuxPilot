#!/bin/sh
# Checks the Docker image on Linux: sh test/docker.sh [port]. Not part of npm test, it needs Docker.
# The port has to be free. The folder config belongs to root, as when Docker creates it.
set -eu
port="${1:-80}"
image=auxpilot-check
root="$(cd "$(dirname "$0")/.." && pwd)"
folder="$(mktemp -d)"
name="auxpilot-check-$$"
finish() { docker rm -f "$name" >/dev/null 2>&1 || true; docker run --rm -v "$folder:/x" --entrypoint sh "$image" -c 'rm -rf /x/*' >/dev/null 2>&1 || true; rmdir "$folder" 2>/dev/null || true; }
trap finish EXIT
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: \"$2\" instead of \"$3\""; docker logs "$name" 2>&1 | tail -15; exit 1; fi; }

docker build -q -t "$image" "$root" >/dev/null
secrets="$(docker run --rm --entrypoint sh "$image" -c 'ls -A /webmixer | grep -E "^(config.*|offline|\.env.*|austausch|\.git)$" || true')"
check "no settings, passwords or recordings in the image" "$secrets" ""

docker run --rm -v "$folder:/x" --entrypoint sh "$image" -c "mkdir -p /x/config/sub && echo '{\"debug\":false,\"server\":{\"port\":$port},\"osc\":{\"port\":18000},\"desk\":{\"ip\":\"127.0.0.1\",\"port\":19000},\"externalDevices\":[]}' > /x/config/global.json && ln -s /etc/passwd /x/config/link && chown -R root:root /x/config && chmod 755 /x/config"
docker run -d --name "$name" --network host -v "$folder/config:/webmixer/config" "$image" >/dev/null
i=0; until docker exec "$name" wget -q -O /dev/null "http://127.0.0.1:$port/alive" 2>/dev/null || [ $i -ge 20 ]; do i=$((i + 1)); sleep 1; done
inside() { docker exec "$name" sh -c "$1"; }
check "port $port answers" "$(inside "wget -q -O /dev/null http://127.0.0.1:$port/alive && echo yes || echo no")" yes
check "the server runs as node" "$(inside "awk '/^Uid/{print \$2,\$3,\$4,\$5}' /proc/1/status")" "1000 1000 1000 1000"
check "its only right is low ports" "$(inside "awk '/^CapEff/{print \$2}' /proc/1/status")" 0000000000000400
check "config belongs to node" "$(inside 'find config ! -user node | wc -l')" 0
check "links in config are not followed" "$(inside 'stat -c %U /etc/passwd')" root
check "node can't change the script that starts as root" "$(inside 'su-exec node test -w /usr/local/bin/docker-start && echo yes || echo no')" no
check "the server can save" "$(docker logs "$name" 2>&1 | grep -c 'nothing is saved' || true)" 0
start="$(date +%s)"; docker stop "$name" >/dev/null
check "it stops at once" "$([ $(($(date +%s) - start)) -lt 5 ] && echo yes || echo no)" yes
echo "ALL OK"
