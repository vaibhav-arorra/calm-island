#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EXT_DIR="$DIR/extension"
OUT_DIR="$DIR/dist"
UUID="calm-island@pxlsstudio.in"

mkdir -p "$OUT_DIR"
rm -f "$OUT_DIR/${UUID}.shell-extension.zip"

echo "==> Compiling GSettings schema..."
glib-compile-schemas "$EXT_DIR/schemas/"

echo "==> Packing ${UUID}.shell-extension.zip..."
gnome-extensions pack "$EXT_DIR" \
  --force \
  --extra-source=voice_assistant.py \
  --out-dir="$OUT_DIR"

echo "==> Built: $OUT_DIR/${UUID}.shell-extension.zip"
ls -lh "$OUT_DIR/${UUID}.shell-extension.zip"
