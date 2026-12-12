#!/usr/bin/env sh
# Starts LayerLoft with one command: ./start.sh
# Installs what is missing and runs the server.
#
# Settings such as PORT and LIBRARY_PATH are read from a .env file (copy
# .env.example to .env) or from the environment.
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "LayerLoft needs Node.js 18 or newer. Install it from https://nodejs.org and try again." >&2
  exit 1
fi

if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)'; then
  echo "LayerLoft needs Node.js 18 or newer. You have $(node --version)." >&2
  exit 1
fi

# Install on the first run, and again whenever the dependency list has changed
# since the last install (for example after switching to a newer version).
if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  echo "Installing dependencies..."
  npm ci
fi

# The port the server will use: the environment first, then .env, then 3000.
port="${PORT:-}"
if [ -z "$port" ] && [ -f .env ]; then
  port=$(sed -n 's/^PORT=//p' .env | tail -n 1 | tr -d ' \r"'"'")
fi
echo "Open http://127.0.0.1:${port:-3000} once the server says it is running. Press Ctrl+C to stop."
exec npm start
