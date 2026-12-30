#!/usr/bin/env bash
set -euo pipefail

UUID="calm-island@pxlsstudio.in"
echo "==> Disabling and uninstalling $UUID..."
gnome-extensions disable "$UUID" 2>/dev/null || true
gnome-extensions uninstall "$UUID" 2>/dev/null || true
echo "==> Removed $UUID. Your personal extensions and settings were untouched."
