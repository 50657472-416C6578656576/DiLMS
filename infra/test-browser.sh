#!/bin/sh
# Use a disposable database only. The test refuses to initialize an existing studio.
set -eu
cd "$(dirname "$0")/.."
: "${SETUP_TOKEN:?Set a disposable setup token}"
export CSRF_TRUSTED_ORIGINS=http://127.0.0.1:5173
python -m uvicorn config.asgi:application --app-dir apps/backend --host 127.0.0.1 --port 8000 --lifespan off --no-access-log &
backend=$!
apps/frontend/node_modules/.bin/vite apps/frontend --host 127.0.0.1 --port 5173 --strictPort &
frontend=$!
trap 'kill "$frontend" "$backend" 2>/dev/null || true' EXIT
for n in $(seq 1 45); do
    if curl --silent --fail http://127.0.0.1:5173/api/health/ >/dev/null; then break; fi
    sleep 1
done
python infra/browser_cycle.py
