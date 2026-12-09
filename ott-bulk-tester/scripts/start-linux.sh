#!/usr/bin/env bash
# Starts the dashboard. On a server with no screen, runs Chrome inside a virtual screen (Xvfb).
cd "$(dirname "$0")/.."
if [ ! -d node_modules ]; then
  npm install
  npx playwright install --with-deps chrome
fi
if [ -z "$DISPLAY" ] && command -v xvfb-run >/dev/null; then
  exec xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/launch.js
else
  exec node scripts/launch.js
fi
