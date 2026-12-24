#!/bin/bash
# Install a development copy for the current macOS account with local ad hoc signing.
set -euo pipefail
cd "$(dirname "$0")"
target="$HOME/Applications/LittleCase.app"
if [ -e "$target" ]; then
  echo "LittleCase already exists in Applications. Preserve it before upgrading."
  exit 1
fi
mkdir -p "$HOME/Applications"
stage="$(mktemp -d "$HOME/Applications/LittleCase-XXXXXX")"
ditto LittleCase.app "$stage/LittleCase.app"
helper="$stage/LittleCase.app/Contents/Resources/app/plugin"
xcrun swiftc "$helper/keychain.swift" -o "$helper/littlecase-keychain"
codesign --force --sign - "$helper/littlecase-keychain"
codesign --force --deep --sign - "$stage/LittleCase.app"
codesign --verify --deep --strict "$stage/LittleCase.app"
mv -n "$stage/LittleCase.app" "$target"
rmdir "$stage"
echo "LittleCase installed."
