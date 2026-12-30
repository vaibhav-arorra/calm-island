#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
UUID="calm-island@pxlsstudio.in"
ZIP="$DIR/dist/${UUID}.shell-extension.zip"

if [[ ! -f "$ZIP" ]]; then
  echo "Building $ZIP..."
  bash "$DIR/scripts/pack.sh"
fi

SANDBOX="$(mktemp -d /tmp/calm-island-test.XXXXXX)"
EXT_DIR="$SANDBOX/.local/share/gnome-shell/extensions/$UUID"
mkdir -p "$EXT_DIR" "$SANDBOX/.config"

echo "==> Setting up isolated sandbox at $SANDBOX"
echo "    (Your real desktop & calm-island@local will NOT be touched.)"
unzip -q -o "$ZIP" -d "$EXT_DIR"
glib-compile-schemas "$EXT_DIR/schemas"

cleanup() {
  echo ""
  echo "==> Cleaning up sandbox $SANDBOX"
  rm -rf "$SANDBOX"
}
trap cleanup EXIT

echo "==> Launching nested GNOME Shell 51 window..."
echo "    Close the nested window (or press Ctrl+C here) when done testing."
echo ""

HOME="$SANDBOX" \
XDG_DATA_HOME="$SANDBOX/.local/share" \
XDG_CONFIG_HOME="$SANDBOX/.config" \
dbus-run-session -- sh -c "
  if gnome-shell --help 2>&1 | grep -q -- '--devkit'; then
    gnome-shell --devkit --wayland-display wayland-calm-test > '$SANDBOX/shell.log' 2>&1 &
  else
    gnome-shell --nested --wayland --wayland-display wayland-calm-test > '$SANDBOX/shell.log' 2>&1 &
  fi
  PID=\$!
  sleep 4
  gnome-extensions enable '$UUID' 2>&1 || true
  echo '==> Extension status:'
  gnome-extensions info '$UUID' 2>&1 || true
  echo ''
  echo '==> To open Preferences inside this test session, run in another terminal:'
  echo '    gnome-extensions prefs $UUID'
  wait \$PID 2>/dev/null || true
"
