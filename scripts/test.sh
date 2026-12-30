#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PASS=0
FAIL=0

check() {
  local label="$1"
  shift
  if "$@" >/tmp/ci_rel_test 2>&1; then
    echo "[PASS] $label"
    PASS=$((PASS + 1))
  else
    echo "[FAIL] $label"
    sed 's/^/       /' /tmp/ci_rel_test
    FAIL=$((FAIL + 1))
  fi
}

echo "=== Calm Island — Lavender Public Release Test Suite ==="

check "metadata.json PXLS Studio UUID, URL & v12" jq -e '.uuid == "calm-island@pxlsstudio.in" and .url == "https://pxlsstudio.in" and .version == 12 and .["settings-schema"] == "org.gnome.shell.extensions.calm-island-public"' "$DIR/extension/metadata.json"
check "extension.js ESM syntax (node)" bash -c "node --input-type=module --check < '$DIR/extension/extension.js'"
check "prefs.js ESM syntax (node)" bash -c "node --input-type=module --check < '$DIR/extension/prefs.js'"
check "voice_assistant.py syntax" python3 -m py_compile "$DIR/extension/voice_assistant.py"
check "No personal hardcoded paths or URLs left" python3 -c "
s = open('$DIR/extension/extension.js').read()
for bad in ('vaibhav.arorra', 'pxlsstudio.in', 'titan.email', 'nvidia_wmi_ec_backlight', \"'BAT1'\"):
    assert bad not in s, f'Found hardcoded string: {bad}'
"
check "Dynamic hardware & app detection present" python3 -c "
s = open('$DIR/extension/extension.js').read()
assert 'findFirstSysfsDir' in s
assert 'findBrowserCmd' in s and 'findTerminalCmd' in s
"
check "Schema XML valid with all 8 keys (incl. feedback-url)" python3 -c "
import xml.etree.ElementTree as ET
tree = ET.parse('$DIR/extension/schemas/org.gnome.shell.extensions.calm-island-public.gschema.xml')
names = {k.attrib['name'] for k in tree.findall('.//key')}
expected = {'open-spotify','toggle-search','toggle-assistant','custom-app-name','custom-app-url','mail-app-url','assistant-enabled','feedback-url'}
assert expected.issubset(names), names
"
check "Feedback URL wired to PXLS Studio email" python3 -c "
s = open('$DIR/extension/schemas/org.gnome.shell.extensions.calm-island-public.gschema.xml').read()
p = open('$DIR/extension/prefs.js').read()
assert 'mailto:vaibhavarora@pxlsstudio.in' in s
assert 'mailto:vaibhavarora@pxlsstudio.in' in p
assert 'calmisland.app' not in open('$DIR/install.sh').read()
assert 'calmisland.app' not in open('$DIR/uninstall.sh').read()
assert 'calmisland.app' not in open('$DIR/scripts/pack.sh').read()
"
check "CSS braces balanced (shell, GTK3, GTK4)" python3 -c "
for p in ('$DIR/extension/stylesheet.css', '$DIR/gtk/gtk3.css', '$DIR/gtk/gtk4.css'):
    s = open(p).read()
    assert s.count('{') == s.count('}'), f'{p}: unbalanced braces'
"
check "Installer scripts valid bash syntax" bash -c "bash -n '$DIR/install.sh' && bash -n '$DIR/uninstall.sh' && bash -n '$DIR/scripts/pack.sh'"

echo "=== Results: $PASS passed, $FAIL failed ==="
rm -f /tmp/ci_rel_test
exit "$FAIL"
