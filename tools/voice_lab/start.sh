#!/bin/sh
# Restart only this checkout's foreground lab on the selected TCP port.
set -eu
cd "$(dirname "$0")"
lab="$PWD/server.py"
port=${TPR_LAB_PORT:-8786}
case "$port" in ''|*[!0-9]*) echo 'Invalid TPR_LAB_PORT' >&2; exit 1;; esac
if command -v lsof >/dev/null; then
    pid=$(lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)
    if [ -n "$pid" ]; then
        case "$(ps -p "$pid" -o command=)" in
            *" $lab") kill -TERM "$pid" ;;
            *) echo "Port $port is in use by another service." >&2; exit 1 ;;
        esac
    fi
fi
exec python3 "$lab"
