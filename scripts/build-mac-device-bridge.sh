#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Build this package on macOS. Cross-building the native capture/input helper is not supported." >&2
  exit 2
fi

require_command() { command -v "$1" >/dev/null || { echo "$1 is required. $2" >&2; exit 2; }; }
require_command node "Install Node.js 22 or newer."
require_command npm "Install npm 10 or newer."
require_command xcrun "Install Xcode Command Line Tools using xcode-select --install."
require_command swiftc "Install Xcode Command Line Tools."
require_command lipo "Install Xcode Command Line Tools."

NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
NPM_MAJOR="$(npm --version | cut -d. -f1)"
(( NODE_MAJOR >= 22 )) || { echo "Node.js 22+ is required." >&2; exit 2; }
(( NPM_MAJOR >= 10 )) || { echo "npm 10+ is required." >&2; exit 2; }

cd "$REPO_ROOT"
echo "Installing UXR workspace dependencies…"
npm install

echo "Building shared contracts, browser SDK, universal Swift helper and Electron app…"
npm run package:mac-bridge

RELEASE_DIR="$REPO_ROOT/apps/device-bridge/release"
find "$RELEASE_DIR" -maxdepth 1 -type f \( -name '*.dmg' -o -name '*.zip' \) -print

echo "Local unsigned/ad-hoc package created. For public distribution, follow docs/macos-release-and-permissions.md to Developer ID-sign and notarize the app."
