# Calm Island — Lavender (`v12`)

**By [PXLS Studio](https://pxlsstudio.in)** · Support & Feedback: [vaibhavarora@pxlsstudio.in](mailto:vaibhavarora@pxlsstudio.in)

A velvet-glass **GNOME Shell 45–51** extension featuring an Apple-style Dynamic Island, debounced auto-hiding capsule dock, Cairo ring gauges & live sparkline, native Control Center, live window previews, drag-to-reorder pinned apps, and an optional Voice Assistant orb.

Works on **any Linux distro running GNOME 45–51** (Ubuntu, Fedora, openSUSE, Arch, Debian, Manjaro, Zorin).

![Calm Island — Lavender Hero Desktop](assets/screenshots/hero-desktop.png)

## Live Demo

![Calm Island — Lavender Live Demo](assets/demo/calm-island-demo.gif)

*(Full HD demo MP4 also attached to the [v12-lavender release](https://github.com/vaibhav-arorra/calm-island/releases/tag/v12-lavender).)*

## Showcase

| Native Control Center | Dynamic Island — Now Playing |
| :---: | :---: |
| ![Control Center](assets/screenshots/control-center.png) | ![Dynamic Island Playing](assets/screenshots/dynamic-island-playing.png) |

| Spotlight Search Everything (`F3`) |
| :---: |
| ![Spotlight Search](assets/screenshots/spotlight-search.png) |

## Features
- **Dynamic Island:** Real Spotify icon (click to open when idle; `F2` shortcut), always-visible camera privacy dot (orange off / glowing green on), live Cairo waveform when playing, and Spotlight-style search bar (`F3`).
- **Debounced Auto-Hide Capsule Dock:** Smoothly slides away when windows fill the screen; hover or scroll the bottom edge to bring it up.
- **System Telemetry Pills:** Live Disk & RAM Cairo ring gauges, smooth CPU sparkline, and Process card.
- **Apps Pill:** Segmented window rings (`1` window = full ring, `N` windows = `N` arcs), pinned vs running separation, smooth neighbor-shifting drag-to-reorder, and right-click context menu (live previews, New Window, Pin/Unpin, Close All).
- **Native Bottom Control Center & Popups:**
  - **Battery (`44×22px` Apple-style):** White normal, red ≤20%, green charging with external bolt; clicking opens **Control Center** (Wi-Fi, Bluetooth, DND, Night Light, Keep Awake, Quiet/Balanced/Performance modes, draggable Volume & Brightness sliders, expandable Suspend/Hibernate/Lock/Reboot/Logout menu).
  - **Wi-Fi icon:** Dedicated cached nearby networks picker.
  - **Volume icon:** Dedicated draggable slider + mute toggle (plus smooth touchpad scroll).
  - **Clock:** Native bottom Calendar card.
- **Voice Assistant Orb (`F4`):** Offline natural-language command box + PipeWire recording (`pw-record`) with optional Gemini API transcription (`GEMINI_API_KEY` or `~/.config/calm-island/gemini_key`).
- **Customizable via Extensions Prefs (`prefs.js`):** Add your own standalone web app URL in the Dev pill, a webmail URL in the Apps pill, and use the built-in **Bug & Feedback Reporter** (opt-in system info, copy Markdown report, or email `vaibhavarora@pxlsstudio.in` directly — zero background telemetry).

## Install

```bash
bash install.sh
```

Then **log out and log back in** on GNOME Wayland (or press `Alt+F2` → `r` on X11).

Optional matching GTK 3 & GTK 4 Lavender theme overrides:
```bash
bash install.sh --with-gtk
```

## Uninstall

```bash
bash uninstall.sh
```

## License
SPDX-License-Identifier: `GPL-3.0-or-later` (see [LICENSE](LICENSE)).
