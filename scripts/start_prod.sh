#!/bin/sh
set -e

if command -v python3 >/dev/null 2>&1 && sh scripts/setup_python.sh && [ -x ".venv/bin/uvicorn" ]; then
  exec .venv/bin/uvicorn backend.main:app --host 0.0.0.0 --port "${PORT:-3000}" --proxy-headers --forwarded-allow-ips='*'
else
  echo "Python backend unavailable in this runtime; starting Node.js server..."
  exec node scripts/cloudrun_server.mjs
fi
