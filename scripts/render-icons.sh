#!/bin/bash
# Renders the app's PNG icons in src/ui/assets/ from src/ui/assets/icon.svg. macOS only: QuickLook
# renders the SVG and compose-icon.swift shapes each icon. Run from the repository root after
# editing the SVG.
set -euo pipefail

assets=src/ui/assets
work=$(mktemp -d)
trap 'rm -r "$work"' EXIT

qlmanage -t -s 1024 -o "$work" "$assets/icon.svg" >/dev/null
swiftc -O scripts/compose-icon.swift -o "$work/compose-icon"
compose() { "$work/compose-icon" "$work/icon.svg.png" "$assets/$1" "$2" "$3" "$4" "$5"; }

# The macOS app icon layout: an 824/1024 rounded square with a drop shadow, on transparency.
compose icon-512.png 512 0.09765625 0.1806640625 1
compose icon-192.png 192 0.09765625 0.1806640625 1
# Full-bleed, for browsers that cut the icon to shape themselves.
compose icon-maskable-512.png 512 0 0 0
compose apple-touch-icon.png 180 0 0 0
# The browser tab icon.
compose favicon.png 64 0 0.2246 0
echo "rendered icons into $assets"
