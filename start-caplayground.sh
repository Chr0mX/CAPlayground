#!/usr/bin/env sh
# Start CAPlayground from a git checkout on a Linux (or macOS) machine, the same way Start-CAPlayground.bat does on Windows:
# installs dependencies when package-lock.json changed, rebuilds when the code changed, then serves on 0.0.0.0:3000.
# Settings come from caplayground.env / caplayground.local.env in this folder (see README). Stop with Ctrl+C or SIGTERM.
#
#   ./start-caplayground.sh
#   PORT=8080 ./start-caplayground.sh
#
# Run it under systemd (scripts/linux/caplayground.service) or tmux/screen to keep it running after you log out.
set -eu

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install the LTS version, 22.5 or newer, from https://nodejs.org (or your package manager) and run this again." >&2
  exit 1
fi
if ! command -v npm >/dev/null 2>&1; then
  echo "npm was not found. It normally comes with Node.js; install it and run this again." >&2
  exit 1
fi

node_version=$(node -p "process.versions.node")
node_major=${node_version%%.*}
if [ "$node_major" -lt 18 ]; then
  echo "Node.js $node_version is too old. Install the current LTS (22.5 or newer) and run this again." >&2
  exit 1
fi

# A server has no desktop: never try to open a browser. (The launcher itself also checks for 22.5+ when local accounts are used.)
CAP_NO_BROWSER=1
export CAP_NO_BROWSER

# exec: signals (Ctrl+C, systemd stop) reach the launcher directly, and it stops the server cleanly.
exec node scripts/windows/run-from-source.js "$@"
