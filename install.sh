#!/usr/bin/env bash
set -euo pipefail

UUID="calm-island@pxlsstudio.in"
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ZIP="$DIR/dist/${UUID}.shell-extension.zip"
WITH_GTK="${1:-}"

if [[ ! -f "$ZIP" ]]; then
  echo "Building extension bundle..."
  bash "$DIR/scripts/pack.sh"
fi

echo "==> Installing $UUID..."
gnome-extensions install --force "$ZIP"
gnome-extensions enable "$UUID" 2>/dev/null || true

if [[ "$WITH_GTK" == "--with-gtk" ]]; then
  echo "==> Installing optional Lavender GTK3/GTK4 theme..."
  mkdir -p "$HOME/.config/gtk-3.0" "$HOME/.config/gtk-4.0"
  cp "$DIR/gtk/gtk3.css" "$HOME/.config/gtk-3.0/gtk.css"
  cp "$DIR/gtk/gtk4.css" "$HOME/.config/gtk-4.0/gtk.css"
fi

echo "==> Done! Log out and log back in on GNOME Wayland to activate Calm Island — Lavender."
