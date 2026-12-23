#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEVICE_BRIDGE_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
REPO_ROOT="$(cd "$DEVICE_BRIDGE_DIR/../../.." && pwd)"
SOURCE="$SCRIPT_DIR/UxrMacHelper.swift"
BUILD_DIR="$SCRIPT_DIR/build"
PUBLISH_DIR="$SCRIPT_DIR/publish"
HELPER_APP="$PUBLISH_DIR/UxrMacHelper.app"
MIN_MACOS="${UXR_MACOS_MIN_VERSION:-12.3}"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "This native helper must be built on macOS with Xcode Command Line Tools." >&2
  exit 2
fi
command -v xcrun >/dev/null || { echo "Install Xcode Command Line Tools: xcode-select --install" >&2; exit 2; }
command -v swiftc >/dev/null || { echo "Swift compiler not found; install Xcode Command Line Tools." >&2; exit 2; }
command -v lipo >/dev/null || { echo "lipo not found; install full Xcode or Command Line Tools." >&2; exit 2; }
xcode-select -p >/dev/null
SDK="$(xcrun --sdk macosx --show-sdk-path)"
mkdir -p "$BUILD_DIR/arm64" "$BUILD_DIR/x86_64" "$PUBLISH_DIR" "$HELPER_APP/Contents/MacOS"

COMMON=(
  -O -sdk "$SDK"
  -framework AppKit
  -framework ApplicationServices
  -framework CoreGraphics
  -framework CryptoKit
)

for ARCH in arm64 x86_64; do
  echo "Building UxrMacHelper for $ARCH (macOS $MIN_MACOS+)…"
  swiftc "${COMMON[@]}" \
    -target "${ARCH}-apple-macos${MIN_MACOS}" \
    "$SOURCE" \
    -o "$BUILD_DIR/$ARCH/UxrMacHelper"
done

lipo -create \
  "$BUILD_DIR/arm64/UxrMacHelper" \
  "$BUILD_DIR/x86_64/UxrMacHelper" \
  -output "$HELPER_APP/Contents/MacOS/UxrMacHelper"
chmod 755 "$HELPER_APP/Contents/MacOS/UxrMacHelper"
cat > "$HELPER_APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>UxrMacHelper</string>
<key>CFBundleIdentifier</key><string>com.universalexperience.runtime.devicebridge.helper</string>
<key>CFBundleName</key><string>UXR Device Bridge Helper</string>
<key>CFBundleDisplayName</key><string>UXR Device Bridge Helper</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>0.3.0</string>
<key>CFBundleShortVersionString</key><string>0.3.0</string>
<key>LSMinimumSystemVersion</key><string>$MIN_MACOS</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST

# Give the helper its own stable code identity because macOS Accessibility
# consent may be attributed separately from the Electron host application.
if [[ "${UXR_MAC_RELEASE_BUILD:-0}" == "1" ]]; then
  IDENTITY="${CSC_NAME:-${UXR_MAC_SIGNING_IDENTITY:-}}"
  [[ -n "$IDENTITY" ]] || { echo "Set CSC_NAME or UXR_MAC_SIGNING_IDENTITY for a signed helper." >&2; exit 2; }
  codesign --force --options runtime --timestamp --sign "$IDENTITY" \
    --identifier com.universalexperience.runtime.devicebridge.helper "$HELPER_APP"
else
  # Ad-hoc signature is for local development only; it does not establish
  # a publisher identity or allow distribution to other Macs.
  codesign --force --deep --sign - --identifier com.universalexperience.runtime.devicebridge.helper "$HELPER_APP"
fi
codesign --verify --deep --strict --verbose=2 "$HELPER_APP"
lipo -info "$HELPER_APP/Contents/MacOS/UxrMacHelper"
echo "Built: $HELPER_APP"
