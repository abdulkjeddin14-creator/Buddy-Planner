#!/bin/sh
# Double-click to start the planner. Close the window to stop it.
cd "$(dirname "$0")" || exit 1
(sleep 1 && open -a "Google Chrome" "http://localhost:${PLANNER_PORT:-8765}") &
exec python3 server.py
