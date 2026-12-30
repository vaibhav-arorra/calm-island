# Calm Island Changelog

All versions are named after calm, cozy color shades.

## v12 — Lavender
- **Zero-glitch debounced dock auto-hide:** removed `restacked` event storms and the 2s sync call, added `_requestDockSync()` debouncing, guarded `_setDockVisible()` against cancelling in-flight transitions to the same target, and debounced `_scheduleRebuildDockApps()`.
- **Razor-sharp Apple battery % + external charging bolt:** spacious `44×22px` capsule with crisp centered `11px` percentage inside and a clean green `⚡` bolt placed **outside** the right nub so digits are never crowded.
- **Smooth neighbor-shifting drag-to-reorder:** lifts the dragged icon above siblings, disables hover-scale conflict during drag, shifts neighboring icons live to preview drop location, and commits `AppFavorites.moveFavoriteToPos` cleanly on release.
- **Clean `40×40` matched Titan Mail icon:** sits on the exact same baseline as every other app icon with a crisp high-contrast rounded badge.
- **Replaced Mic pill with standalone Antigravity Siri-style Voice Assistant (`F4`):** glowing Lavender orb backed by `scripts/voice_assistant.py` (uses `pw-record` + optional Gemini API transcription via `GEMINI_API_KEY` or `~/.config/calm-island/gemini_key` + `spd-say` TTS + instant offline natural-language command box).
- **Keep Awake (Caffeine) toggle** added in Control Center alongside DND & Night Light.
- **Full Lavender (`#c4b5fd`) & Periwinkle (`#a5b4fc`) velvet-glass palette** across GNOME Shell, GTK3, and GTK4.

## v11 — Powder Blush
- **Right-click app menu in Apps pill:** live `Clutter.Clone` window previews, **New Window**, **Pin / Unpin**, and **Close All Windows**.
- **Search bar click-outside fix:** wraps the dismiss layer and Search card in a single modal container so clicking anywhere outside closes Search immediately while typing works reliably on Wayland.
- **Wi-Fi popup glitch fix:** switches to cached `nmcli --rescan no`, parses escaped `\:` colons properly, and guards height/width updates so rows never flicker.
- **Pinned vs running app separation:** shows pinned favorites (including Titan Mail) on the left, a subtle vertical divider, and unpinned running apps separately on the right.
- **Drag-to-reorder pinned icons:** drag any pinned app icon left/right inside the Apps pill to rearrange favorites live via `AppFavorites.moveFavoriteToPos`.
- **Real Titan Mail logo:** bundled downloaded `icons/titan-mail.png` inside the extension.
- **Smaller Apple-style battery + charging lightning bolt:** compact `36×19px` capsule (pure white normal, red ≤20%, green charging) with a crisp lightning indicator while plugged in.
- **3 Performance Modes in Control Center:** **Quiet**, **Balanced**, and **Performance** backed by `/sys/firmware/acpi/platform_profile`.
- **Bottom dock auto-hide reliability fix:** checks live pointer bounds instead of stale hover state, resets stuck hover on new window creation, and runs a lightweight periodic sync guard.
- **Antigravity Command & Voice Pill:** upgraded circular mic pill with quick natural-language command box (controls volume, mute, Wi-Fi, lock, Spotify, PXLS Admin, Terminal, or opens Antigravity) plus right-click instant mute.
- **Powder Blush (`#f0c4c8`)** subtle accent highlight paired with Espresso & Champagne Gold.

## v10 — Champagne Glow
- Added `F2` (Open Spotify) and `F3` (Toggle Dynamic Island Search) via extension-only GSettings schema (zero system shortcuts modified).
- Added stage-captured smooth slider dragging for Volume & Brightness.
- Added two-finger touchpad `SCROLL_SMOOTH` support on Volume & Mic pills.
- Added Do Not Disturb and Night Light toggles in Control Center.

## v9 — Warm Linen
- Fixed Dynamic Island Search (`Gio.AppInfo` → `Shell.App` lookup + `Main.pushModal` focus).
- Added draggable Brightness slider (`Main.brightnessManager.globalScale`).
- Removed Terminal from Apps pill, added Titan Mail launcher, removed icon hover backdrop, added segmented Cairo window rings and right-click live window previews.

## v8 — Toasted Espresso
- Removed 1px fullscreen top bar bleed and hid Dynamic Island in fullscreen.
- Fixed bottom dock hover double-pop bounce.
- Rebuilt Apple-style battery % with native St/Pango widgets (white normal, red ≤20%).
- Added Dynamic Island Search button, dedicated Wi-Fi & Volume popups, and expandable upward Power drawer (Suspend, Hibernate, Lock, Reboot, Logout).

## v7 — Burnished Gold
- Replaced stage `button-press-event` dismiss with non-flickering `_popupDismissLayer`.
- Removed bottom dock backdrop scrim.
- Fixed absolute launcher paths for Antigravity, Terminal, and standalone PXLS Admin app window.

## v6 — Mocha Amber
- Redesigned into warm espresso & champagne gold `52px` stadium capsules.
- Added auto-hiding dock with hover/scroll reveal.
- Replaced top-bar Quick Settings / Date menu toggles with native bottom Control Center, Calendar, and Weather popups.

## v5 — Obsidian Mint
- Built Apple-style obsidian Dynamic Island with real Spotify icon & idle click-to-launch.
- Added always-visible camera privacy dot (orange off / glowing green on).
- Added smooth Cairo equalizer waveform, spring hover physics, scroll volume/mic, and dock icon magnification.

## v4 — Smoked Slate
- Fixed Overview double-dock collision and search bar top overlap.
- Unified capsule heights (`44px`), added Cairo ring gauges and smooth CPU sparkline, and disabled redundant top-bar extensions (`Vitals`, `weatherornot`, `apps-menu`, `places-menu`).

## v3 — Midnight Teal
- Initial capsule pill dock layout with bottom strut, coding/dev port pill, and auto-hiding top bar.
