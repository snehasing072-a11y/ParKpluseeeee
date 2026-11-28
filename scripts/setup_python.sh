#!/bin/sh
set -e

if [ -x ".venv/bin/uvicorn" ] && .venv/bin/python -c "import fastapi, sqlalchemy, pandas, numpy, sklearn, lightgbm" 2>/dev/null; then
  exit 0
fi

LOCK_DIR="/tmp/parkpulse_setup_python.lock"
PID_FILE="$LOCK_DIR/pid"

acquire_lock() {
  if mkdir "$LOCK_DIR" 2>/dev/null; then
    echo "$$" > "$PID_FILE"
    return 0
  fi
  return 1
}

if ! acquire_lock; then
  # Allow a brief moment for a concurrent process to finish writing its PID file
  sleep 1
  OWNER_PID=$(cat "$PID_FILE" 2>/dev/null || true)

  if [ -z "$OWNER_PID" ] || ! kill -0 "$OWNER_PID" 2>/dev/null; then
    echo "Recovering stale Python setup lock (previous PID: ${OWNER_PID:-none})..."
    rm -rf "$LOCK_DIR" 2>/dev/null || true
    acquire_lock || true
  else
    echo "Python environment setup already in progress (PID $OWNER_PID); waiting..."
    WAIT=0
    while [ -d "$LOCK_DIR" ] && [ "$WAIT" -lt 180 ]; do
      CURRENT_PID=$(cat "$PID_FILE" 2>/dev/null || true)
      if [ -n "$CURRENT_PID" ] && ! kill -0 "$CURRENT_PID" 2>/dev/null; then
        echo "Lock owner PID $CURRENT_PID exited; recovering lock..."
        rm -rf "$LOCK_DIR" 2>/dev/null || true
        break
      fi
      sleep 1
      WAIT=$((WAIT + 1))
    done
    if [ -x ".venv/bin/uvicorn" ] && .venv/bin/python -c "import fastapi, sqlalchemy, pandas, numpy, sklearn, lightgbm" 2>/dev/null; then
      exit 0
    fi
    if [ ! -f "$PID_FILE" ] || [ "$(cat "$PID_FILE" 2>/dev/null || true)" != "$$" ]; then
      rm -rf "$LOCK_DIR" 2>/dev/null || true
      acquire_lock || true
    fi
  fi
fi
trap 'if [ "$(cat "$PID_FILE" 2>/dev/null || true)" = "$$" ]; then rm -rf "$LOCK_DIR" 2>/dev/null || true; fi' EXIT INT TERM

echo "Setting up Python virtual environment for ParkPulse FastAPI backend..."
if [ ! -x ".venv/bin/python" ]; then
  python3 -m venv --without-pip .venv
fi

if [ ! -x ".venv/bin/pip" ]; then
  curl -sSL https://bootstrap.pypa.io/get-pip.py -o /tmp/get-pip.py
  .venv/bin/python /tmp/get-pip.py -q
fi

.venv/bin/pip install -q -r backend/requirements.txt
