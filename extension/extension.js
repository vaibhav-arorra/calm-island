// SPDX-License-Identifier: GPL-3.0-or-later
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import Meta from 'gi://Meta';
import Cairo from 'cairo';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';
const MAX_DOCK_APPS = 8;
const DOCK_HEIGHT = 52;
const DOCK_BOTTOM_MARGIN = 12;
const DOCK_HIDDEN_OFFSET = DOCK_HEIGHT + DOCK_BOTTOM_MARGIN + 32;
const DEV_PORTS = [3000, 3001, 4173, 4200, 5000, 5173, 5174, 8000, 8080, 8081, 8888, 9000];
const SPOTIFY_ICON_PATHS = [
    '/snap/spotify/current/usr/share/spotify/icons/spotify-linux-128.png',
    '/snap/spotify/current/usr/share/spotify/icons/spotify-linux-64.png',
    '/usr/share/icons/hicolor/128x128/apps/spotify-client.png',
];

function findFirstSysfsDir(baseDir, prefix = '') {
    try {
        const dir = Gio.File.new_for_path(baseDir);
        if (!dir.query_exists(null))
            return null;
        const it = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        let info;
        while ((info = it.next_file(null)) !== null) {
            const name = info.get_name();
            if (!prefix || name.startsWith(prefix)) {
                it.close(null);
                return GLib.build_filenamev([baseDir, name]);
            }
        }
        it.close(null);
    } catch {
        // ignore unreadable sysfs
    }
    return null;
}

function findBrowserCmd(url) {
    for (const bin of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'brave-browser', 'microsoft-edge']) {
        const found = GLib.find_program_in_path(bin);
        if (found)
            return [found, `--app=${url}`, '--new-window'];
    }
    return ['xdg-open', url];
}

function findTerminalCmd(cwd = null) {
    const candidates = [
        ['gnome-terminal', cwd ? `--working-directory=${cwd}` : null],
        ['ptyxis', cwd ? `--working-directory=${cwd}` : null],
        ['kgx', cwd ? `--working-directory=${cwd}` : null],
        ['kitty', cwd ? `--directory=${cwd}` : null],
        ['alacritty', cwd ? `--working-directory=${cwd}` : null],
        ['konsole', cwd ? `--workdir` : null, cwd],
        ['xfce4-terminal', cwd ? `--working-directory=${cwd}` : null],
        ['xterm', null],
    ];
    for (const [bin, ...args] of candidates) {
        const found = GLib.find_program_in_path(bin);
        if (found)
            return [found, ...args.filter(Boolean)];
    }
    return null;
}

const EXCLUDED_DOCK_IDS = new Set([
    'org.gnome.Terminal.desktop',
    'gnome-terminal.desktop',
    'org.gnome.Console.desktop',
    'org.gnome.Ptyxis.desktop',
    'org.kde.konsole.desktop',
    'konsole.desktop',
    'xterm.desktop',
]);
const TERMINAL_CANDIDATES = [];
const ANTIGRAVITY_CANDIDATES = [
    [GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'antigravity'])],
    ['antigravity'],
];
const PXLS_ADMIN_CANDIDATES = [];
const TITAN_MAIL_CANDIDATES = [];

// Lavender Velvet-Glass Palette (v12 — Lavender)
const COLOR_LAVENDER = [0.769, 0.710, 0.992];    // #c4b5fd
const COLOR_PERIWINKLE = [0.647, 0.706, 0.988];  // #a5b4fc
const COLOR_CRIMSON = [0.973, 0.443, 0.443];     // #f87171
const COLOR_SPOTIFY = [0.114, 0.725, 0.329];     // #1db954
const VOICE_WAV_PATH = '/tmp/calm_island_voice.wav';

function unpackValue(val) {
    if (val === null || val === undefined)
        return val;
    if (typeof val === 'object' && typeof val.recursiveUnpack === 'function')
        return val.recursiveUnpack();
    if (typeof val === 'object' && typeof val.deep_unpack === 'function')
        return val.deep_unpack();
    if (typeof val === 'object' && typeof val.unpack === 'function')
        return val.unpack();
    return val;
}

function asString(val, fallback = '') {
    const u = unpackValue(val);
    if (typeof u === 'string')
        return u;
    if (Array.isArray(u))
        return u.map(x => asString(x)).filter(Boolean).join(', ');
    if (u === null || u === undefined)
        return fallback;
    return String(u);
}

function asNumber(val, fallback = 0) {
    const u = unpackValue(val);
    const n = Number(u);
    return Number.isFinite(n) ? n : fallback;
}

function runCmdAsync(argv, callback) {
    try {
        const proc = Gio.Subprocess.new(
            argv,
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE
        );
        proc.communicate_utf8_async(null, null, (p, res) => {
            try {
                const [, stdout] = p.communicate_utf8_finish(res);
                if (callback)
                    callback(p.get_successful(), (stdout ?? '').trim());
            } catch {
                if (callback)
                    callback(false, '');
            }
        });
    } catch {
        if (callback)
            callback(false, '');
    }
}

function readTextFile(path) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        if (!ok)
            return '';
        return new TextDecoder('utf-8').decode(bytes);
    } catch {
        return '';
    }
}

function formatGiB(kb) {
    return (kb / (1024 * 1024)).toFixed(1);
}

function formatDurationUs(us) {
    const totalSec = Math.max(0, Math.floor(us / 1_000_000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function vBox(styleClass = '') {
    return new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        style_class: styleClass,
    });
}

function hBox(styleClass = '') {
    return new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        style_class: styleClass,
    });
}

function symIcon(name, size = 16, styleClass = 'ci-icon') {
    return new St.Icon({
        icon_name: name,
        icon_size: size,
        style_class: styleClass,
        y_align: Clutter.ActorAlign.CENTER,
    });
}

function createSpotifyIcon(size = 20) {
    for (const path of SPOTIFY_ICON_PATHS) {
        const f = Gio.File.new_for_path(path);
        if (f.query_exists(null)) {
            return new St.Icon({
                gicon: Gio.FileIcon.new(f),
                icon_size: size,
                style_class: 'ci-spotify-icon',
                y_align: Clutter.ActorAlign.CENTER,
            });
        }
    }
    return new St.Icon({
        icon_name: 'spotify',
        fallback_icon_name: 'audio-x-generic-symbolic',
        icon_size: size,
        style_class: 'ci-spotify-icon',
        y_align: Clutter.ActorAlign.CENTER,
    });
}

function launchApp(commands) {
    for (const argv of commands) {
        try {
            const proc = Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE);
            if (proc)
                return true;
        } catch {
            // try next candidate
        }
    }
    return false;
}

function launchSpotify() {
    try {
        const app = Shell.AppSystem.get_default().lookup_app('spotify_spotify.desktop')
            ?? Shell.AppSystem.get_default().lookup_app('spotify.desktop')
            ?? Shell.AppSystem.get_default().lookup_app('com.spotify.Client.desktop');
        if (app) {
            app.activate();
            return true;
        }
    } catch {
        // fallback
    }
    return launchApp([
        ['/snap/bin/spotify'],
        ['spotify'],
        ['flatpak', 'run', 'com.spotify.Client'],
    ]);
}

function launchAntigravity() {
    try {
        const app = Shell.AppSystem.get_default().lookup_app('antigravity.desktop')
            ?? Shell.AppSystem.get_default().lookup_app('antigravity-ide.desktop');
        if (app) {
            app.activate();
            return true;
        }
    } catch {
        // fallback
    }
    return launchApp(ANTIGRAVITY_CANDIDATES);
}

function launchTerminal(cwd = null) {
    const cmd = findTerminalCmd(cwd);
    if (cmd)
        return launchApp([cmd]);
    if (cwd)
        return launchApp([['xdg-open', cwd]]);
    return false;
}

function launchCustomUrl(url) {
    if (!url || !/^https?:\/\//i.test(url))
        return false;
    return launchApp([findBrowserCmd(url), ['xdg-open', url]]);
}

function launchPxlsAdmin(customUrl = '') {
    return launchCustomUrl(customUrl);
}

function launchTitanMail(mailUrl = '') {
    return launchCustomUrl(mailUrl);
}

function createTitanMailIcon(extPath, size = 26) {
    try {
        const iconPath = GLib.build_filenamev([extPath, 'icons', 'titan-mail.png']);
        const f = Gio.File.new_for_path(iconPath);
        if (f.query_exists(null)) {
            return new St.Icon({
                gicon: Gio.FileIcon.new(f),
                icon_size: size,
                style_class: 'ci-titan-img',
                y_align: Clutter.ActorAlign.CENTER,
                x_align: Clutter.ActorAlign.CENTER,
            });
        }
    } catch {
        // fallback below
    }
    return symIcon('mail-unread-symbolic', Math.max(16, size - 8), 'ci-icon-blush');
}

function splitNmcliEscaped(line) {
    const out = [];
    let cur = '';
    for (let i = 0; i < line.length; i++) {
        if (line[i] === '\\' && i + 1 < line.length && (line[i + 1] === ':' || line[i + 1] === '\\')) {
            cur += line[i + 1];
            i++;
        } else if (line[i] === ':') {
            out.push(cur);
            cur = '';
        } else {
            cur += line[i];
        }
    }
    out.push(cur);
    return out;
}

// Segmented Cairo ring around dock icons: 1 window = full ring, N windows = N divided arcs!
function createSegmentedRing(size, getCountFn, getFocusedFn) {
    const area = new St.DrawingArea({
        width: size,
        height: size,
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
    });
    area.connect('repaint', self => {
        const count = Math.min(6, Math.max(0, getCountFn() || 0));
        if (count === 0) {
            const cr = self.get_context();
            cr.$dispose();
            return;
        }
        const cr = self.get_context();
        const [w, h] = self.get_surface_size();
        const cx = w / 2;
        const cy = h / 2;
        const lw = getFocusedFn() ? 2.4 : 1.9;
        const r = Math.min(w, h) / 2 - lw;
        const gap = count === 1 ? 0 : 0.24;
        const segArc = (Math.PI * 2 - gap * count) / count;
        const startOffset = -Math.PI / 2 + (count > 1 ? gap / 2 : 0);

        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setLineWidth(lw);
        if (getFocusedFn())
            cr.setSourceRGBA(COLOR_LAVENDER[0], COLOR_LAVENDER[1], COLOR_LAVENDER[2], 0.96);
        else
            cr.setSourceRGBA(0.96, 0.95, 0.99, 0.54);

        for (let i = 0; i < count; i++) {
            const a0 = startOffset + i * (segArc + gap);
            const a1 = a0 + segArc;
            cr.arc(cx, cy, r, a0, a1);
            cr.stroke();
        }
        cr.$dispose();
    });
    return area;
}

function vDivider() {
    return new St.Widget({
        style_class: 'ci-vdivider',
        y_align: Clutter.ActorAlign.CENTER,
    });
}

function createRingGauge(size, colorRgb, getPctFn) {
    const area = new St.DrawingArea({
        width: size,
        height: size,
        y_align: Clutter.ActorAlign.CENTER,
    });
    area.connect('repaint', self => {
        const cr = self.get_context();
        const [w, h] = self.get_surface_size();
        const cx = w / 2;
        const cy = h / 2;
        const lineWidth = 2.8;
        const r = Math.min(w, h) / 2 - lineWidth;
        const pct = Math.max(0, Math.min(100, getPctFn() || 0)) / 100;

        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setLineWidth(lineWidth);

        cr.setSourceRGBA(0.96, 0.94, 0.90, 0.14);
        cr.arc(cx, cy, r, 0, Math.PI * 2);
        cr.stroke();

        if (pct > 0.01) {
            const rgb = pct >= 0.88 ? COLOR_CRIMSON : colorRgb;
            cr.setSourceRGBA(rgb[0], rgb[1], rgb[2], 0.96);
            cr.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + pct * Math.PI * 2);
            cr.stroke();
        }

        cr.setSourceRGBA(colorRgb[0], colorRgb[1], colorRgb[2], 0.45);
        cr.arc(cx, cy, 1.5, 0, Math.PI * 2);
        cr.fill();

        cr.$dispose();
    });
    return area;
}

function createSparkline(width, height, getDataFn, options = {}) {
    const showGrid = Boolean(options.showGrid);
    const lineWidth = options.lineWidth ?? 1.9;
    const getPulseFn = options.getPulseFn ?? (() => 1);
    const area = new St.DrawingArea({
        width,
        height,
        y_align: Clutter.ActorAlign.CENTER,
    });
    area.connect('repaint', self => {
        const cr = self.get_context();
        const [w, h] = self.get_surface_size();
        const raw = getDataFn() ?? [];
        const data = raw.length >= 2 ? raw : [0, 0];
        const padX = 3;
        const padY = 3;
        const plotW = Math.max(1, w - padX * 2);
        const plotH = Math.max(1, h - padY * 2);

        if (showGrid) {
            cr.setLineWidth(1);
            cr.setSourceRGBA(0.96, 0.94, 0.90, 0.08);
            for (const frac of [0.25, 0.5, 0.75]) {
                const gy = Math.round(padY + plotH * frac) + 0.5;
                cr.moveTo(padX, gy);
                cr.lineTo(w - padX, gy);
                cr.stroke();
            }
        }

        const maxVal = Math.max(25, ...data);
        const pts = data.map((v, idx) => {
            const x = padX + (idx / (data.length - 1)) * plotW;
            const norm = Math.max(0, Math.min(1, v / maxVal));
            const y = padY + plotH - norm * plotH;
            return [x, y];
        });

        const latest = data[data.length - 1] ?? 0;
        const rgb = latest >= 78 ? COLOR_CRIMSON : COLOR_LAVENDER;

        const grad = new Cairo.LinearGradient(0, padY, 0, h);
        grad.addColorStopRGBA(0, rgb[0], rgb[1], rgb[2], showGrid ? 0.36 : 0.30);
        grad.addColorStopRGBA(1, rgb[0], rgb[1], rgb[2], 0.0);

        cr.moveTo(pts[0][0], h - padY);
        cr.lineTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) {
            const prev = pts[i - 1];
            const curr = pts[i];
            const midX = (prev[0] + curr[0]) / 2;
            cr.curveTo(midX, prev[1], midX, curr[1], curr[0], curr[1]);
        }
        cr.lineTo(pts[pts.length - 1][0], h - padY);
        cr.closePath();
        cr.setSource(grad);
        cr.fill();

        cr.setLineWidth(lineWidth);
        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setLineJoin(Cairo.LineJoin.ROUND);
        cr.setSourceRGBA(rgb[0], rgb[1], rgb[2], 0.96);
        cr.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) {
            const prev = pts[i - 1];
            const curr = pts[i];
            const midX = (prev[0] + curr[0]) / 2;
            cr.curveTo(midX, prev[1], midX, curr[1], curr[0], curr[1]);
        }
        cr.stroke();

        const last = pts[pts.length - 1];
        const pulse = getPulseFn();
        cr.setSourceRGBA(rgb[0], rgb[1], rgb[2], 0.24 + 0.16 * pulse);
        cr.arc(last[0], last[1], (showGrid ? 5.5 : 3.8) + pulse * 1.4, 0, Math.PI * 2);
        cr.fill();

        cr.setSourceRGBA(rgb[0], rgb[1], rgb[2], 1);
        cr.arc(last[0], last[1], showGrid ? 2.8 : 2.1, 0, Math.PI * 2);
        cr.fill();

        cr.$dispose();
    });
    return area;
}

function createWaveformArea(width, height, getPhaseFn, getPlayingFn) {
    const area = new St.DrawingArea({
        width,
        height,
        y_align: Clutter.ActorAlign.CENTER,
    });
    area.connect('repaint', self => {
        const cr = self.get_context();
        const [w, h] = self.get_surface_size();
        const phase = getPhaseFn();
        const playing = getPlayingFn();
        const barCount = 5;
        const barW = 2.6;
        const gap = (w - barCount * barW) / (barCount - 1);

        cr.setLineCap(Cairo.LineCap.ROUND);
        for (let i = 0; i < barCount; i++) {
            const x = i * (barW + gap) + barW / 2;
            const wave = 0.5 + 0.5 * Math.sin(phase * 1.2 + i * 1.05) * Math.cos(phase * 0.43 + i * 0.6);
            const barH = playing
                ? Math.max(4, 4 + wave * (h - 5))
                : 4;
            const y1 = (h - barH) / 2;
            const y2 = y1 + barH;
            const alpha = playing ? 0.85 + 0.15 * wave : 0.42;
            const rgb = playing ? COLOR_SPOTIFY : COLOR_LAVENDER;
            cr.setSourceRGBA(rgb[0], rgb[1], rgb[2], alpha);
            cr.setLineWidth(barW);
            cr.moveTo(x, y1);
            cr.lineTo(x, y2);
            cr.stroke();
        }
        cr.$dispose();
    });
    return area;
}

function scanScratchProjects() {
    const root = GLib.build_filenamev([GLib.get_home_dir(), '.gemini', 'antigravity', 'scratch']);
    const dir = Gio.File.new_for_path(root);
    if (!dir.query_exists(null))
        return [];
    const projects = [];
    try {
        const enumerator = dir.enumerate_children(
            'standard::name,standard::type,time::modified',
            Gio.FileQueryInfoFlags.NONE,
            null
        );
        let info;
        while ((info = enumerator.next_file(null)) !== null) {
            if (info.get_file_type() !== Gio.FileType.DIRECTORY)
                continue;
            const name = info.get_name();
            if (name.startsWith('.') || name.startsWith('_'))
                continue;
            projects.push({
                name,
                path: GLib.build_filenamev([root, name]),
                mtime: info.get_modification_date_time()?.to_unix() ?? 0,
            });
        }
        enumerator.close(null);
    } catch {
        // ignore unreadable dir
    }
    return projects.sort((a, b) => b.mtime - a.mtime).slice(0, 6);
}

function tryEvalMath(query) {
    const clean = query.trim();
    if (!/^[\d\s+\-*/().]+$/.test(clean) || !/[+\-*/]/.test(clean))
        return null;
    try {
        const val = Function(`"use strict"; return (${clean});`)();
        if (typeof val === 'number' && Number.isFinite(val))
            return Number.isInteger(val) ? String(val) : val.toFixed(4).replace(/\.?0+$/, '');
    } catch {
        return null;
    }
    return null;
}

export default class CalmIslandExtension extends Extension {
    enable() {
        this._timers = [];
        this._signals = [];
        this._dockHideTimerId = 0;
        this._dockSyncTimerId = 0;
        this._dockRebuildTimerId = 0;
        this._dockTargetVisible = true;
        this._volThrottleId = 0;
        this._voiceRecProc = null;
        this._voiceListening = false;
        this._voiceStatus = 'Tap orb & speak, or type a command';
        this._sessionSettings = null;
        try {
            this._sessionSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.session'});
        } catch {
            this._sessionSettings = null;
        }
        this._prevCpu = null;
        this._cpuHistory = Array(24).fill(0);
        this._miniCpuHistory = Array(14).fill(0);
        this._activePopup = null;
        this._activePopupKey = null;
        this._activePopupAnchor = null;
        this._popupDismissLayer = null;
        this._popupKeyId = 0;
        this._modalGrab = null;
        this._brightnessPct = 75;
        this._dragCleanup = null;
        this._scrollAccumVol = 0;
        this._scrollAccumMic = 0;
        this._settings = null;
        this._notifSettings = null;
        this._colorSettings = null;
        this._modalContainer = null;
        this._powerProfile = 'balanced';
        this._lastVoiceStatus = 'Type or run a command to control your laptop';
        try {
            this._notifSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
        } catch {
            this._notifSettings = null;
        }
        try {
            this._colorSettings = new Gio.Settings({schema_id: 'org.gnome.settings-daemon.plugins.color'});
        } catch {
            this._colorSettings = null;
        }
        this._activeMprisBus = null;
        this._mprisPlaying = false;
        this._mprisTitle = '';
        this._mprisArtist = '';
        this._mprisLengthUs = 0;
        this._mprisPosUs = 0;
        this._islandHovered = false;
        this._cameraActive = false;
        this._dockHovered = false;
        this._dockShown = true;
        this._animPhase = 0;
        this._displayDiskPct = 0;
        this._displayRamPct = 0;
        this._micMuted = false;
        this._micVol = 0;
        this._spkMuted = false;
        this._spkVol = 0;
        this._wifiOn = true;
        this._wifiSsid = '';
        this._btOn = false;
        this._weatherText = '--°';
        this._weatherDetail = '';
        this._batteryPct = 0;
        this._batteryCharging = false;
        this._topBarForced = false;
        this._topBarHovered = false;
        this._devPorts = [];
        this._latestStats = {
            cpu: 0,
            ramPct: 0,
            ramUsedGiB: '0.0',
            diskUsedPct: 0,
            diskFreeValue: '--',
            procs: [],
        };

        this._hideOverviewDash();
        this._hidePanelByDefault();
        this._buildDynamicIsland();
        this._buildBottomDock();
        this._bindKeybindings();
        this._bindSignals();

        this._refreshStats();
        this._refreshAudio();
        this._refreshBrightness();
        this._refreshBattery();
        this._refreshMpris();
        this._refreshCamera();
        this._refreshClock();
        this._refreshWeather();
        this._refreshDevPorts();
        this._refreshNetworkAndPower();
        this._rebuildDockApps();
        this._syncDockAutoHide(true);

        this._timers.push(GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
            this._refreshStats();
            this._refreshAudio();
            this._refreshMpris();
            this._refreshCamera();
            return GLib.SOURCE_CONTINUE;
        }));
        this._timers.push(GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 5, () => {
            this._refreshDevPorts();
            this._refreshNetworkAndPower();
            return GLib.SOURCE_CONTINUE;
        }));
        this._timers.push(GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 15, () => {
            this._refreshClock();
            this._refreshBattery();
            return GLib.SOURCE_CONTINUE;
        }));
        this._timers.push(GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1200, () => {
            this._refreshWeather();
            return GLib.SOURCE_CONTINUE;
        }));
        this._timers.push(GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
            this._tickAnimations();
            return GLib.SOURCE_CONTINUE;
        }));
    }

    disable() {
        this._stopVoiceRecording(true);
        this._unbindKeybindings();
        this._closePopup();
        if (this._dockHideTimerId) {
            GLib.source_remove(this._dockHideTimerId);
            this._dockHideTimerId = 0;
        }
        if (this._dockSyncTimerId) {
            GLib.source_remove(this._dockSyncTimerId);
            this._dockSyncTimerId = 0;
        }
        if (this._dockRebuildTimerId) {
            GLib.source_remove(this._dockRebuildTimerId);
            this._dockRebuildTimerId = 0;
        }
        if (this._volThrottleId) {
            GLib.source_remove(this._volThrottleId);
            this._volThrottleId = 0;
        }

        for (const id of this._timers)
            GLib.source_remove(id);
        this._timers = [];

        for (const [obj, id] of this._signals) {
            try {
                obj.disconnect(id);
            } catch {
                // ignore
            }
        }
        this._signals = [];

        this._restoreOverviewDash();
        this._restorePanel();

        for (const chrome of [
            this._islandChrome,
            this._dockChrome,
            this._bottomHoverZone,
            this._topHoverZone,
        ]) {
            if (chrome) {
                try {
                    Main.layoutManager.removeChrome(chrome);
                } catch {
                    // ignore
                }
                chrome.destroy();
            }
        }
        this._islandChrome = null;
        this._dockChrome = null;
        this._bottomHoverZone = null;
        this._topHoverZone = null;
        this._overviewControls = null;
        this._overviewDash = null;
    }

    _connect(obj, sig, handler) {
        const id = obj.connect(sig, handler);
        this._signals.push([obj, id]);
        return id;
    }

    // ─── Custom Extension Shortcuts (F2 Spotify, F3 Search) ──────────────
    // Uses our own extension schema ONLY — zero existing system shortcuts changed!
    _bindKeybindings() {
        try {
            this._settings = this.getSettings();
            Main.wm.addKeybinding(
                'open-spotify',
                this._settings,
                Meta.KeyBindingFlags.NONE,
                Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
                () => {
                    this._springPop(this._islandContainer, 1.12);
                    launchSpotify();
                }
            );
            Main.wm.addKeybinding(
                'toggle-search',
                this._settings,
                Meta.KeyBindingFlags.NONE,
                Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP,
                () => {
                    if (this._activePopupKey === 'search') {
                        this._closePopup();
                        return;
                    }
                    if (this._islandChrome && !this._islandChrome.visible)
                        this._islandChrome.visible = true;
                    this._togglePopup('search', this._islandContainer, () => this._createSearchPopup());
                }
            );
            Main.wm.addKeybinding(
                'toggle-assistant',
                this._settings,
                Meta.KeyBindingFlags.NONE,
                Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP,
                () => {
                    if (this._activePopupKey === 'assistant') {
                        this._closePopup();
                        return;
                    }
                    this._ensureDockOpen();
                    this._togglePopup('assistant', this._assistantPill, () => this._createAssistantPopup());
                }
            );
        } catch {
            // Schema not compiled yet; skip gracefully
        }
    }

    _unbindKeybindings() {
        try {
            Main.wm.removeKeybinding('open-spotify');
            Main.wm.removeKeybinding('toggle-search');
            Main.wm.removeKeybinding('toggle-assistant');
        } catch {
            // ignore
        }
        this._settings = null;
    }

    // ─── Tactile Spring Animation Helpers ────────────────────────────────
    _prepPivot(actor) {
        actor.set_pivot_point(0.5, 0.5);
    }

    _springPop(actor, peakScale = 1.07) {
        if (!actor)
            return;
        this._prepPivot(actor);
        actor.ease({
            scale_x: peakScale,
            scale_y: peakScale,
            duration: 90,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                actor.ease({
                    scale_x: 1.0,
                    scale_y: 1.0,
                    duration: 210,
                    mode: Clutter.AnimationMode.EASE_OUT_BACK,
                });
            },
        });
    }

    _attachSpringPill(actor, liftY = -3, hoverScale = 1.035) {
        this._prepPivot(actor);
        this._connect(actor, 'enter-event', () => {
            this._ensureDockOpen();
            actor.ease({
                translation_y: liftY,
                scale_x: hoverScale,
                scale_y: hoverScale,
                duration: 165,
                mode: Clutter.AnimationMode.EASE_OUT_BACK,
            });
            return Clutter.EVENT_PROPAGATE;
        });
        this._connect(actor, 'leave-event', () => {
            actor.ease({
                translation_y: 0,
                scale_x: 1.0,
                scale_y: 1.0,
                duration: 200,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _tickAnimations() {
        this._animPhase += 0.16;
        const pulse = 0.5 + 0.5 * Math.sin(this._animPhase * 1.15);

        const diskDiff = this._latestStats.diskUsedPct - this._displayDiskPct;
        if (Math.abs(diskDiff) > 0.15) {
            this._displayDiskPct += diskDiff * 0.14;
            this._diskRing?.queue_repaint();
        }
        const ramDiff = this._latestStats.ramPct - this._displayRamPct;
        if (Math.abs(ramDiff) > 0.15) {
            this._displayRamPct += ramDiff * 0.14;
            this._ramRing?.queue_repaint();
        }

        if (this._miniSpark && (this._animPhase % 0.32 < 0.17))
            this._miniSpark.queue_repaint();

        if (this._islandWave && this._mprisPlaying)
            this._islandWave.queue_repaint();

        if (this._camDot) {
            if (this._cameraActive) {
                this._camDot.opacity = Math.round(180 + pulse * 75);
                this._camDot.set_scale(1.0 + pulse * 0.22, 1.0 + pulse * 0.22);
            } else {
                this._camDot.opacity = 238;
                this._camDot.set_scale(1.0, 1.0);
            }
        }

        if (this._devDot) {
            if (this._devPorts.length > 0)
                this._devDot.opacity = Math.round(165 + pulse * 90);
            else
                this._devDot.opacity = 225;
        }
    }

    // ─── Rock-Solid Auto-Hide Dock (Zero Double-Pop!) ────────────────────
    _isPointerInBottomBand() {
        try {
            const m = Main.layoutManager.primaryMonitor;
            if (!m)
                return false;
            const [, py] = global.get_pointer();
            return py >= m.y + m.height - DOCK_HEIGHT - DOCK_BOTTOM_MARGIN - 24;
        } catch {
            return false;
        }
    }

    _isFocusedFullscreen() {
        try {
            const win = global.display?.focus_window;
            return Boolean(win && win.is_fullscreen?.());
        } catch {
            return false;
        }
    }

    _isAnyWindowNearBottom() {
        try {
            const m = Main.layoutManager.primaryMonitor;
            if (!m)
                return false;
            const win = global.display?.focus_window;
            if (!win || win.minimized)
                return false;
            if (win.get_monitor() !== Main.layoutManager.primaryIndex)
                return false;
            if (win.is_fullscreen?.())
                return true;
            const rect = win.get_frame_rect();
            const threshold = m.y + m.height - DOCK_HEIGHT - DOCK_BOTTOM_MARGIN - 8;
            return rect.y + rect.height >= threshold;
        } catch {
            return false;
        }
    }

    _ensureDockOpen() {
        if (this._dockHideTimerId) {
            GLib.source_remove(this._dockHideTimerId);
            this._dockHideTimerId = 0;
        }
        if (this._dockSyncTimerId) {
            GLib.source_remove(this._dockSyncTimerId);
            this._dockSyncTimerId = 0;
        }
        this._dockHovered = true;
        this._setDockVisible(true);
    }

    _scheduleDockHideCheck() {
        if (this._dockHideTimerId) {
            GLib.source_remove(this._dockHideTimerId);
            this._dockHideTimerId = 0;
        }
        this._dockHideTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 420, () => {
            this._dockHideTimerId = 0;
            if (this._isPointerInBottomBand() || this._activePopupKey) {
                this._dockHovered = true;
                return GLib.SOURCE_REMOVE;
            }
            this._dockHovered = false;
            this._syncDockAutoHide();
            return GLib.SOURCE_REMOVE;
        });
    }

    _requestDockSync(delayMs = 140) {
        if (this._dockSyncTimerId) {
            GLib.source_remove(this._dockSyncTimerId);
            this._dockSyncTimerId = 0;
        }
        this._dockSyncTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
            this._dockSyncTimerId = 0;
            this._syncDockAutoHide();
            return GLib.SOURCE_REMOVE;
        });
    }

    _syncDockAutoHide(instant = false) {
        const ptrInBottom = this._isPointerInBottomBand();
        if (!ptrInBottom && this._dockHovered)
            this._dockHovered = false;
        if (Main.overview.visible || this._activePopupKey || ptrInBottom) {
            this._setDockVisible(true, instant);
            return;
        }
        this._setDockVisible(!this._isAnyWindowNearBottom(), instant);
    }

    _setDockVisible(visible, instant = false) {
        if (!this._dockChrome)
            return;
        // Never restart or thrash an animation that is already heading to the same target!
        if (this._dockTargetVisible === visible && !instant)
            return;
        this._dockTargetVisible = visible;
        this._dockShown = visible;

        const targetY = visible ? 0 : DOCK_HIDDEN_OFFSET;
        const targetOpacity = visible ? 255 : 0;

        this._dockChrome.remove_all_transitions();

        if (instant) {
            this._dockChrome.translation_y = targetY;
            this._dockChrome.opacity = targetOpacity;
            this._dockChrome.visible = visible;
            return;
        }

        if (visible)
            this._dockChrome.visible = true;

        this._dockChrome.ease({
            translation_y: targetY,
            opacity: targetOpacity,
            duration: visible ? 220 : 180,
            mode: visible ? Clutter.AnimationMode.EASE_OUT_CUBIC : Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => {
                if (!this._dockTargetVisible)
                    this._dockChrome.visible = false;
            },
        });
    }

    // ─── Prevent Double Dock in GNOME Overview ───────────────────────────
    _hideOverviewDash() {
        try {
            this._overviewControls = Main.overview?._overview?.controls ?? null;
            this._overviewDash = Main.overview?.dash ?? this._overviewControls?._dash ?? null;
            if (this._overviewDash) {
                this._origDashHeight = this._overviewDash.height;
                this._overviewDash.hide();
                this._overviewDash.set_height(0);
            }
        } catch {
            // safe fallback
        }
    }

    _restoreOverviewDash() {
        try {
            if (this._overviewDash) {
                this._overviewDash.set_height(this._origDashHeight > 0 ? this._origDashHeight : -1);
                this._overviewDash.show();
            }
            if (this._overviewControls)
                this._overviewControls.remove_style_class_name('ci-overview-active');
        } catch {
            // safe fallback
        }
    }

    // ─── Zero-Bleed Auto-Hiding Top Bar ──────────────────────────────────
    _hidePanelByDefault() {
        this._panelBox = Main.layoutManager.panelBox;
        this._origPanelHeight = this._panelBox.height || 34;
        this._panelBox.add_style_class_name('ci-panel-calm');
        this._setTopBarVisible(false, true);

        this._topHoverZone = new St.Widget({
            reactive: true,
            style_class: 'ci-top-hover-zone',
        });
        Main.layoutManager.addTopChrome(this._topHoverZone, {
            affectsStruts: false,
            trackFullscreen: true,
        });
        this._connect(this._topHoverZone, 'enter-event', () => {
            if (this._isFocusedFullscreen())
                return Clutter.EVENT_PROPAGATE;
            this._topBarHovered = true;
            this._setTopBarVisible(true);
            return Clutter.EVENT_PROPAGATE;
        });
        this._connect(Main.panel, 'leave-event', () => {
            this._topBarHovered = false;
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 260, () => {
                if (!this._topBarHovered && !this._topBarForced && !Main.overview.visible)
                    this._setTopBarVisible(false);
                return GLib.SOURCE_REMOVE;
            });
            return Clutter.EVENT_PROPAGATE;
        });
        this._positionTopHoverZone();
    }

    _positionTopHoverZone() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m || !this._topHoverZone)
            return;
        this._topHoverZone.set_position(m.x, m.y);
        this._topHoverZone.set_size(Math.max(180, Math.round(m.width * 0.34)), 3);
    }

    _setTopBarVisible(visible, instant = false) {
        if (!this._panelBox)
            return;
        // Push WAY off-screen when hidden so not even a 1px border leaks in fullscreen!
        const targetY = visible ? 0 : -(Math.max(this._origPanelHeight, 36) + 28);
        const targetOpacity = visible ? 255 : 0;

        this._updateIslandVisibility(visible);
        this._panelBox.remove_all_transitions();

        if (visible) {
            this._panelBox.remove_style_class_name('ci-panel-hidden');
            this._panelBox.visible = true;
        } else {
            this._panelBox.add_style_class_name('ci-panel-hidden');
        }

        if (instant) {
            this._panelBox.translation_y = targetY;
            this._panelBox.opacity = targetOpacity;
            this._panelBox.visible = visible;
            return;
        }

        this._panelBox.ease({
            translation_y: targetY,
            opacity: targetOpacity,
            duration: 165,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            onComplete: () => {
                if (!visible && !this._topBarHovered && !this._topBarForced && !Main.overview.visible)
                    this._panelBox.visible = false;
            },
        });
    }

    _updateIslandVisibility(barVisibleOverride = null) {
        if (!this._islandChrome)
            return;
        const barShown = barVisibleOverride !== null
            ? barVisibleOverride
            : (this._topBarHovered || this._topBarForced || Main.overview.visible);
        const fullscreen = this._isFocusedFullscreen() && this._activePopupKey !== 'search';
        this._islandChrome.visible = !barShown && !fullscreen;
    }

    _restorePanel() {
        if (!this._panelBox)
            return;
        this._panelBox.remove_style_class_name('ci-panel-calm');
        this._panelBox.remove_style_class_name('ci-panel-hidden');
        this._panelBox.translation_y = 0;
        this._panelBox.opacity = 255;
        this._panelBox.visible = true;
    }

    // ─── Apple-Style Dynamic Island + Search + Spotify + Camera Dot ──────
    _buildDynamicIsland() {
        this._islandChrome = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'ci-island-shell',
        });

        // Main capsule container holding clickable Spotify/Media area + Search icon + Camera dot
        this._islandContainer = hBox('ci-island');
        this._islandContainer.reactive = true;
        this._prepPivot(this._islandContainer);

        this._islandMainBtn = new St.Button({
            style_class: 'ci-island-main-btn',
            reactive: true,
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const mainRow = hBox('ci-island-row');

        this._spotifySlot = new St.Bin({
            style_class: 'ci-island-spotify',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._spotifySlot.set_child(createSpotifyIcon(20));

        this._islandLabel = new St.Label({
            text: 'Spotify',
            style_class: 'ci-island-label',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });

        this._islandWave = createWaveformArea(
            26,
            16,
            () => this._animPhase,
            () => this._mprisPlaying
        );
        this._islandWave.visible = false;

        mainRow.add_child(this._spotifySlot);
        mainRow.add_child(this._islandLabel);
        mainRow.add_child(this._islandWave);
        this._islandMainBtn.set_child(mainRow);

        // Search button inside Dynamic Island → expands into live Spotlight bar!
        this._islandSearchBtn = new St.Button({
            style_class: 'ci-island-search-btn',
            reactive: true,
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._islandSearchBtn.set_child(symIcon('system-search-symbolic', 14, 'ci-icon-accent'));
        this._connect(this._islandSearchBtn, 'clicked', () => {
            this._springPop(this._islandSearchBtn, 1.2);
            this._togglePopup('search', this._islandContainer, () => this._createSearchPopup());
        });

        // Always-visible Camera privacy dot: ORANGE = off, glowing GREEN = on!
        this._camDotWrap = new St.Bin({
            style_class: 'ci-cam-wrap',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._camDot = new St.Widget({
            style_class: 'ci-cam-dot ci-cam-off',
            y_align: Clutter.ActorAlign.CENTER,
            x_align: Clutter.ActorAlign.CENTER,
        });
        this._prepPivot(this._camDot);
        this._camDotWrap.set_child(this._camDot);

        this._islandContainer.add_child(this._islandMainBtn);
        this._islandContainer.add_child(this._islandSearchBtn);
        this._islandContainer.add_child(this._camDotWrap);

        this._connect(this._islandContainer, 'enter-event', () => {
            this._islandHovered = true;
            this._updateIslandVisuals();
            this._islandContainer.ease({
                scale_x: 1.05,
                scale_y: 1.07,
                translation_y: 2,
                duration: 200,
                mode: Clutter.AnimationMode.EASE_OUT_BACK,
            });
            return Clutter.EVENT_PROPAGATE;
        });
        this._connect(this._islandContainer, 'leave-event', () => {
            this._islandHovered = false;
            this._updateIslandVisuals();
            this._islandContainer.ease({
                scale_x: 1.0,
                scale_y: 1.0,
                translation_y: 0,
                duration: 220,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
            return Clutter.EVENT_PROPAGATE;
        });

        this._connect(this._islandMainBtn, 'clicked', () => {
            this._springPop(this._islandContainer, 1.09);
            if (!this._mprisPlaying)
                launchSpotify();
            else
                this._togglePopup('media', this._islandContainer, () => this._createMediaPopup());
        });

        this._connect(this._islandMainBtn, 'button-press-event', (_actor, event) => {
            if (event.get_button() === Clutter.BUTTON_SECONDARY) {
                this._springPop(this._islandContainer, 1.08);
                this._togglePopup('media', this._islandContainer, () => this._createMediaPopup());
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._islandChrome.add_child(this._islandContainer);
        Main.layoutManager.addTopChrome(this._islandChrome, {
            affectsStruts: false,
            trackFullscreen: true,
        });
        this._updateIslandVisuals();
        this._updateIslandVisibility();
    }

    _positionIsland() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m || !this._islandChrome)
            return;
        const [, w] = this._islandChrome.get_preferred_width(-1);
        this._islandChrome.set_position(m.x + Math.round((m.width - w) / 2), m.y + 5);
    }

    _updateIslandVisuals() {
        if (!this._islandContainer || !this._islandLabel || !this._islandWave)
            return;

        if (this._mprisPlaying && this._mprisTitle) {
            const shortTitle = this._mprisTitle.length > 22
                ? `${this._mprisTitle.slice(0, 20)}…`
                : this._mprisTitle;
            this._islandLabel.set_text(shortTitle);
            this._islandLabel.visible = true;
            this._islandWave.visible = true;
            this._islandContainer.add_style_class_name('ci-island-playing');
        } else {
            this._islandContainer.remove_style_class_name('ci-island-playing');
            this._islandWave.visible = false;
            if (this._islandHovered) {
                this._islandLabel.set_text('Spotify');
                this._islandLabel.visible = true;
            } else {
                this._islandLabel.visible = false;
            }
        }

        if (this._camDot) {
            this._camDot.style_class = this._cameraActive
                ? 'ci-cam-dot ci-cam-on'
                : 'ci-cam-dot ci-cam-off';
        }

        if (this._cameraActive)
            this._islandContainer.add_style_class_name('ci-island-cam-live');
        else
            this._islandContainer.remove_style_class_name('ci-island-cam-live');

        this._positionIsland();
    }

    _refreshCamera() {
        runCmdAsync(
            ['sh', '-c', 'for d in /dev/video*; do [ -e "$d" ] && fuser "$d" >/dev/null 2>&1 && echo ON && exit 0; done; echo OFF'],
            (ok, out) => {
                const isOn = ok && out.trim() === 'ON';
                const changed = isOn !== this._cameraActive;
                this._cameraActive = isOn;
                this._updateIslandVisuals();
                if (changed && this._islandContainer)
                    this._springPop(this._islandContainer, 1.10);
            }
        );
    }

    _refreshMpris() {
        Gio.DBus.session.call(
            'org.freedesktop.DBus',
            '/org/freedesktop/DBus',
            'org.freedesktop.DBus',
            'ListNames',
            null,
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (conn, res) => {
                try {
                    const reply = conn.call_finish(res);
                    const names = reply.deep_unpack()[0];
                    const players = names.filter(n => n.startsWith(MPRIS_PREFIX));
                    if (players.length === 0) {
                        this._activeMprisBus = null;
                        this._mprisPlaying = false;
                        this._mprisTitle = '';
                        this._mprisArtist = '';
                        this._mprisLengthUs = 0;
                        this._mprisPosUs = 0;
                        this._updateIslandVisuals();
                        return;
                    }
                    const preferred = players.find(n => n.toLowerCase().includes('spotify')) ?? players[0];
                    this._activeMprisBus = preferred;
                    this._fetchMprisProps(preferred);
                } catch {
                    // ignore
                }
            }
        );
    }

    _fetchMprisProps(bus) {
        Gio.DBus.session.call(
            bus,
            '/org/mpris/MediaPlayer2',
            'org.freedesktop.DBus.Properties',
            'GetAll',
            new GLib.Variant('(s)', ['org.mpris.MediaPlayer2.Player']),
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (conn, res) => {
                try {
                    const reply = conn.call_finish(res);
                    const props = reply.deep_unpack()[0];
                    const status = asString(props.PlaybackStatus, '');
                    const meta = unpackValue(props.Metadata) ?? {};
                    const wasPlaying = this._mprisPlaying;
                    this._mprisPlaying = status === 'Playing';
                    this._mprisTitle = asString(meta['xesam:title'], '');
                    this._mprisArtist = asString(meta['xesam:artist'], '');
                    this._mprisLengthUs = asNumber(meta['mpris:length'], 0);
                    this._mprisPosUs = asNumber(props.Position, 0);
                    this._updateIslandVisuals();
                    if (this._mprisPlaying && !wasPlaying)
                        this._springPop(this._islandContainer, 1.09);
                } catch {
                    this._mprisPlaying = false;
                    this._updateIslandVisuals();
                }
            }
        );
    }

    _mprisAction(method) {
        if (!this._activeMprisBus)
            return;
        Gio.DBus.session.call(
            this._activeMprisBus,
            '/org/mpris/MediaPlayer2',
            'org.mpris.MediaPlayer2.Player',
            method,
            null,
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            () => this._refreshMpris()
        );
    }

    // ─── Razor-Sharp Apple Battery Capsule + External Charging Bolt ──────
    _buildAppleBatteryWidget() {
        const outer = hBox('ci-abat-outer');
        outer.y_align = Clutter.ActorAlign.CENTER;

        const body = new St.Widget({
            style_class: 'ci-abat-body',
            layout_manager: new Clutter.BinLayout(),
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._batFill = new St.Widget({
            style_class: 'ci-abat-fill ci-abat-normal',
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.FILL,
        });

        this._batPctLabel = new St.Label({
            text: '--',
            style_class: 'ci-abat-label ci-abat-label-dark',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });

        body.add_child(this._batFill);
        body.add_child(this._batPctLabel);

        const nub = new St.Widget({
            style_class: 'ci-abat-nub',
            y_align: Clutter.ActorAlign.CENTER,
        });

        // Clean lightning bolt placed OUTSIDE right nub so % numeral is never crowded!
        this._batBolt = new St.Label({
            text: '⚡',
            style_class: 'ci-abat-bolt',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });

        outer.add_child(body);
        outer.add_child(nub);
        outer.add_child(this._batBolt);
        return outer;
    }

    _updateAppleBatteryWidget() {
        if (!this._batFill || !this._batPctLabel)
            return;
        const pct = Math.max(0, Math.min(100, Math.round(this._batteryPct ?? 0)));
        const maxFillW = 40;
        this._batFill.set_width(Math.max(4, Math.round((pct / 100) * maxFillW)));
        this._batPctLabel.set_text(`${pct}`);
        if (this._batBolt)
            this._batBolt.visible = Boolean(this._batteryCharging);

        if (pct <= 20) {
            this._batFill.style_class = 'ci-abat-fill ci-abat-low';
            this._batPctLabel.style_class = 'ci-abat-label ci-abat-label-light';
        } else if (this._batteryCharging) {
            this._batFill.style_class = 'ci-abat-fill ci-abat-charging';
            this._batPctLabel.style_class = 'ci-abat-label ci-abat-label-dark';
        } else {
            this._batFill.style_class = 'ci-abat-fill ci-abat-normal';
            this._batPctLabel.style_class = pct >= 42
                ? 'ci-abat-label ci-abat-label-dark'
                : 'ci-abat-label ci-abat-label-light';
        }
    }

    // ─── Auto-Hiding 52px Warm-Luxury Capsule Dock (No Backdrop!) ────────
    _buildBottomDock() {
        this._bottomHoverZone = new St.Widget({
            style_class: 'ci-bottom-hover-zone',
            reactive: true,
        });
        Main.layoutManager.addTopChrome(this._bottomHoverZone, {
            affectsStruts: false,
            trackFullscreen: true,
        });
        this._connect(this._bottomHoverZone, 'enter-event', () => {
            this._ensureDockOpen();
            return Clutter.EVENT_PROPAGATE;
        });
        this._connect(this._bottomHoverZone, 'scroll-event', () => {
            this._ensureDockOpen();
            return Clutter.EVENT_PROPAGATE;
        });

        this._dockChrome = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'ci-dock-container',
            reactive: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._prepPivot(this._dockChrome);
        this._connect(this._dockChrome, 'enter-event', () => {
            this._ensureDockOpen();
            return Clutter.EVENT_PROPAGATE;
        });
        this._connect(this._dockChrome, 'leave-event', () => {
            this._scheduleDockHideCheck();
            return Clutter.EVENT_PROPAGATE;
        });
        this._connect(this._dockChrome, 'scroll-event', () => {
            this._ensureDockOpen();
            return Clutter.EVENT_PROPAGATE;
        });

        // 1. Disk Pill
        this._diskPill = new St.Button({
            style_class: 'ci-capsule ci-telemetry-pill',
            reactive: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const diskRow = hBox('ci-seg-row');
        this._diskRing = createRingGauge(24, COLOR_LAVENDER, () => this._displayDiskPct);
        this._diskValLabel = new St.Label({text: '-- GB', style_class: 'ci-stat-val', y_align: Clutter.ActorAlign.CENTER});
        this._diskUnitLabel = new St.Label({text: 'free', style_class: 'ci-stat-unit', y_align: Clutter.ActorAlign.CENTER});
        diskRow.add_child(this._diskRing);
        diskRow.add_child(this._diskValLabel);
        diskRow.add_child(this._diskUnitLabel);
        this._diskPill.set_child(diskRow);
        this._attachSpringPill(this._diskPill);
        this._connect(this._diskPill, 'clicked', () => {
            this._springPop(this._diskPill, 1.06);
            this._togglePopup('stats', this._diskPill, () => this._createStatsPopup());
        });

        // 2. RAM Pill
        this._ramPill = new St.Button({
            style_class: 'ci-capsule ci-telemetry-pill ci-ram-pill',
            reactive: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const ramRow = hBox('ci-seg-row');
        this._ramRing = createRingGauge(24, COLOR_PERIWINKLE, () => this._displayRamPct);
        this._ramPctLabel = new St.Label({text: '--%', style_class: 'ci-stat-val', y_align: Clutter.ActorAlign.CENTER});
        this._ramGiBLabel = new St.Label({text: '0.0G', style_class: 'ci-stat-unit', y_align: Clutter.ActorAlign.CENTER});
        ramRow.add_child(this._ramRing);
        ramRow.add_child(this._ramPctLabel);
        ramRow.add_child(this._ramGiBLabel);
        this._ramPill.set_child(ramRow);
        this._attachSpringPill(this._ramPill);
        this._connect(this._ramPill, 'clicked', () => {
            this._springPop(this._ramPill, 1.06);
            this._togglePopup('stats', this._ramPill, () => this._createStatsPopup());
        });

        // 3. CPU Pill
        this._cpuPill = new St.Button({
            style_class: 'ci-capsule ci-telemetry-pill',
            reactive: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const cpuRow = hBox('ci-seg-row');
        cpuRow.add_child(symIcon('cpu-symbolic', 16, 'ci-icon-accent'));
        this._cpuLabel = new St.Label({text: '--%', style_class: 'ci-stat-val', y_align: Clutter.ActorAlign.CENTER});
        cpuRow.add_child(this._cpuLabel);
        this._miniSpark = createSparkline(56, 24, () => this._miniCpuHistory, {
            lineWidth: 2.0,
            getPulseFn: () => 0.5 + 0.5 * Math.sin(this._animPhase * 1.3),
        });
        cpuRow.add_child(this._miniSpark);
        this._cpuPill.set_child(cpuRow);
        this._attachSpringPill(this._cpuPill);
        this._connect(this._cpuPill, 'clicked', () => {
            this._springPop(this._cpuPill, 1.06);
            this._togglePopup('stats', this._cpuPill, () => this._createStatsPopup());
        });

        // 4. Status Pill:
        //    Weather -> Weather popup
        //    Wi-Fi   -> Wi-Fi Networks popup
        //    Volume  -> Draggable Volume Slider popup (scroll adjusts +-5%)
        //    Battery -> ONLY trigger for Control Center!
        //    Clock   -> Calendar popup
        this._statusPill = hBox('ci-capsule ci-status-pill');
        this._statusPill.y_align = Clutter.ActorAlign.CENTER;
        this._prepPivot(this._statusPill);

        this._weatherBtn = new St.Button({style_class: 'ci-seg-btn', reactive: true, y_align: Clutter.ActorAlign.CENTER});
        const weatherRow = hBox('ci-seg-row-tight');
        weatherRow.add_child(symIcon('weather-few-clouds-symbolic', 16, 'ci-icon-accent'));
        this._weatherLabel = new St.Label({text: '--°', style_class: 'ci-stat-val', y_align: Clutter.ActorAlign.CENTER});
        weatherRow.add_child(this._weatherLabel);
        this._weatherBtn.set_child(weatherRow);
        this._connect(this._weatherBtn, 'clicked', () => {
            this._springPop(this._weatherBtn, 1.12);
            this._togglePopup('weather', this._weatherBtn, () => this._createWeatherPopup());
        });

        this._wifiBtn = new St.Button({style_class: 'ci-seg-btn', reactive: true, y_align: Clutter.ActorAlign.CENTER});
        this._wifiBtn.set_child(symIcon('network-wireless-symbolic', 16, 'ci-icon'));
        this._connect(this._wifiBtn, 'clicked', () => {
            this._springPop(this._wifiBtn, 1.16);
            this._togglePopup('wifi', this._wifiBtn, () => this._createWifiPopup());
        });

        this._volBtn = new St.Button({style_class: 'ci-seg-btn', reactive: true, y_align: Clutter.ActorAlign.CENTER});
        this._volIcon = symIcon('audio-volume-high-symbolic', 16, 'ci-icon');
        this._volBtn.set_child(this._volIcon);
        this._connect(this._volBtn, 'clicked', () => {
            this._springPop(this._volBtn, 1.16);
            this._togglePopup('volume', this._volBtn, () => this._createVolumePopup());
        });
        this._connect(this._volBtn, 'scroll-event', (_actor, event) => {
            const dir = event.get_scroll_direction();
            if (dir === Clutter.ScrollDirection.UP) {
                runCmdAsync(['/usr/bin/wpctl', 'set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', '5%+'], () => this._refreshAudio());
                return Clutter.EVENT_STOP;
            }
            if (dir === Clutter.ScrollDirection.DOWN) {
                runCmdAsync(['/usr/bin/wpctl', 'set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', '5%-'], () => this._refreshAudio());
                return Clutter.EVENT_STOP;
            }
            if (dir === Clutter.ScrollDirection.SMOOTH) {
                const [, dy] = event.get_scroll_delta();
                this._scrollAccumVol += dy;
                if (Math.abs(this._scrollAccumVol) >= 0.35) {
                    const step = this._scrollAccumVol < 0 ? '4%+' : '4%-';
                    this._scrollAccumVol = 0;
                    runCmdAsync(['/usr/bin/wpctl', 'set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', step], () => this._refreshAudio());
                }
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._batBtn = new St.Button({style_class: 'ci-seg-btn ci-bat-btn', reactive: true, y_align: Clutter.ActorAlign.CENTER});
        this._batBtn.set_child(this._buildAppleBatteryWidget());
        this._connect(this._batBtn, 'clicked', () => {
            this._springPop(this._batBtn, 1.12);
            // Control Center opens ONLY on clicking the battery icon!
            this._togglePopup('control', this._batBtn, () => this._createControlCenterPopup());
        });

        this._clockBtn = new St.Button({style_class: 'ci-seg-btn', reactive: true, y_align: Clutter.ActorAlign.CENTER});
        this._clockLabel = new St.Label({text: '--:--', style_class: 'ci-clock-text', y_align: Clutter.ActorAlign.CENTER});
        this._clockBtn.set_child(this._clockLabel);
        this._connect(this._clockBtn, 'clicked', () => {
            this._springPop(this._clockBtn, 1.08);
            this._togglePopup('calendar', this._clockBtn, () => this._createCalendarPopup());
        });

        this._statusPill.add_child(this._weatherBtn);
        this._statusPill.add_child(vDivider());
        this._statusPill.add_child(this._wifiBtn);
        this._statusPill.add_child(this._volBtn);
        this._statusPill.add_child(this._batBtn);
        this._statusPill.add_child(vDivider());
        this._statusPill.add_child(this._clockBtn);

        // 5. Dev & Ports Pill
        this._devPill = new St.Button({
            style_class: 'ci-capsule ci-dev-pill',
            reactive: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const devRow = hBox('ci-seg-row');
        this._devDot = new St.Widget({style_class: 'ci-dot ci-dot-idle', y_align: Clutter.ActorAlign.CENTER});
        devRow.add_child(this._devDot);
        devRow.add_child(symIcon('utilities-terminal-symbolic', 16, 'ci-icon-accent'));
        this._devLabel = new St.Label({text: 'Dev', style_class: 'ci-stat-val', y_align: Clutter.ActorAlign.CENTER});
        devRow.add_child(this._devLabel);
        this._devPill.set_child(devRow);
        this._attachSpringPill(this._devPill);
        this._connect(this._devPill, 'clicked', () => {
            this._springPop(this._devPill, 1.06);
            this._togglePopup('dev', this._devPill, () => this._createDevPopup());
        });

        // 6. Apps Capsule Pill
        this._appsPill = hBox('ci-capsule ci-apps-pill');
        this._appsPill.y_align = Clutter.ActorAlign.CENTER;

        this._appGridBtn = new St.Button({
            style_class: 'ci-grid-btn',
            reactive: true,
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._appGridBtn.set_child(symIcon('view-app-grid-symbolic', 20, 'ci-icon'));
        this._prepPivot(this._appGridBtn);
        this._connect(this._appGridBtn, 'enter-event', () => {
            this._appGridBtn.ease({scale_x: 1.15, scale_y: 1.15, translation_y: -3, duration: 170, mode: Clutter.AnimationMode.EASE_OUT_BACK});
            return Clutter.EVENT_PROPAGATE;
        });
        this._connect(this._appGridBtn, 'leave-event', () => {
            this._appGridBtn.ease({scale_x: 1.0, scale_y: 1.0, translation_y: 0, duration: 190, mode: Clutter.AnimationMode.EASE_OUT_CUBIC});
            return Clutter.EVENT_PROPAGATE;
        });
        this._connect(this._appGridBtn, 'clicked', () => {
            this._springPop(this._appGridBtn, 1.18);
            this._closePopup();
            if (Main.overview.visible)
                Main.overview.hide();
            else
                Main.overview.showApps();
        });

        this._appsBox = hBox('ci-apps-row');
        this._appsBox.y_align = Clutter.ActorAlign.CENTER;

        this._appsPill.add_child(this._appGridBtn);
        this._appsPill.add_child(vDivider());
        this._appsPill.add_child(this._appsBox);

        // 7. Standalone Antigravity Siri-Style Voice Assistant Pill (F4)
        this._assistantPill = new St.Button({
            style_class: 'ci-capsule ci-assistant-pill',
            reactive: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._assistantIcon = symIcon('audio-input-microphone-symbolic', 18, 'ci-icon-accent');
        this._assistantPill.set_child(this._assistantIcon);
        this._attachSpringPill(this._assistantPill, -3, 1.09);
        this._connect(this._assistantPill, 'clicked', () => {
            this._springPop(this._assistantPill, 1.14);
            this._togglePopup('assistant', this._assistantPill, () => this._createAssistantPopup());
        });

        this._dockChrome.add_child(this._diskPill);
        this._dockChrome.add_child(this._ramPill);
        this._dockChrome.add_child(this._cpuPill);
        this._dockChrome.add_child(this._statusPill);
        this._dockChrome.add_child(this._devPill);
        this._dockChrome.add_child(this._appsPill);
        this._dockChrome.add_child(this._assistantPill);

        Main.layoutManager.addTopChrome(this._dockChrome, {
            affectsStruts: false,
            trackFullscreen: true,
        });

        this._positionDock();
    }

    _positionDock() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m || !this._dockChrome)
            return;

        if (this._bottomHoverZone) {
            this._bottomHoverZone.set_position(m.x, m.y + m.height - 5);
            this._bottomHoverZone.set_size(m.width, 5);
        }

        const [, w] = this._dockChrome.get_preferred_width(-1);
        const [, h] = this._dockChrome.get_preferred_height(-1);
        const dockY = m.y + m.height - Math.max(h, DOCK_HEIGHT) - DOCK_BOTTOM_MARGIN;
        this._dockChrome.set_position(
            m.x + Math.round((m.width - w) / 2),
            dockY
        );
    }

    _scheduleRebuildDockApps() {
        if (this._dockRebuildTimerId) {
            GLib.source_remove(this._dockRebuildTimerId);
            this._dockRebuildTimerId = 0;
        }
        this._dockRebuildTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 110, () => {
            this._dockRebuildTimerId = 0;
            this._rebuildDockApps();
            return GLib.SOURCE_REMOVE;
        });
    }

    _rebuildDockApps() {
        if (!this._appsBox)
            return;
        this._appsBox.destroy_all_children();

        const favMgr = AppFavorites.getAppFavorites();
        const favs = favMgr.getFavorites().filter(a => !EXCLUDED_DOCK_IDS.has(a.get_id()));
        const running = Shell.AppSystem.get_default().get_running().filter(a => !EXCLUDED_DOCK_IDS.has(a.get_id()));
        const favIds = new Set(favs.map(a => a.get_id()));
        const runningOnly = running.filter(a => !favIds.has(a.get_id()));
        const focusedApp = Shell.WindowTracker.get_default()?.focus_app ?? null;
        const pinnedBtns = [];
        let activeDragBtn = null;

        const addAppIcon = (app, isPinned, pinnedIndex = -1) => {
            const btn = new St.Button({
                style_class: 'ci-dock-app-btn',
                reactive: true,
                can_focus: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._prepPivot(btn);
            if (isPinned)
                pinnedBtns.push(btn);

            const isFocused = Boolean(focusedApp && focusedApp.get_id() === app.get_id());
            const iconWrap = new St.Widget({
                width: 40,
                height: 40,
                layout_manager: new Clutter.BinLayout(),
                y_align: Clutter.ActorAlign.CENTER,
                x_align: Clutter.ActorAlign.CENTER,
            });
            const ring = createSegmentedRing(40, () => app.get_n_windows(), () => isFocused);
            const icon = app.create_icon_texture(28);
            icon.x_align = Clutter.ActorAlign.CENTER;
            icon.y_align = Clutter.ActorAlign.CENTER;
            iconWrap.add_child(ring);
            iconWrap.add_child(icon);
            btn.set_child(iconWrap);

            btn.connect('enter-event', () => {
                if (activeDragBtn)
                    return Clutter.EVENT_PROPAGATE;
                btn.ease({scale_x: 1.22, scale_y: 1.22, translation_y: -7, duration: 180, mode: Clutter.AnimationMode.EASE_OUT_BACK});
                return Clutter.EVENT_PROPAGATE;
            });
            btn.connect('leave-event', () => {
                if (activeDragBtn)
                    return Clutter.EVENT_PROPAGATE;
                btn.ease({scale_x: 1.0, scale_y: 1.0, translation_y: 0, duration: 200, mode: Clutter.AnimationMode.EASE_OUT_CUBIC});
                return Clutter.EVENT_PROPAGATE;
            });

            let dragStartX = null;
            let dragged = false;
            let dragMotionId = 0;
            let dragReleaseId = 0;
            const slotWidth = 46;
            const cleanupDrag = () => {
                activeDragBtn = null;
                if (dragMotionId) {
                    try {
                        global.stage.disconnect(dragMotionId);
                    } catch {
                        // ignore
                    }
                    dragMotionId = 0;
                }
                if (dragReleaseId) {
                    try {
                        global.stage.disconnect(dragReleaseId);
                    } catch {
                        // ignore
                    }
                    dragReleaseId = 0;
                }
            };

            btn.connect('button-press-event', (_actor, event) => {
                const button = event.get_button();
                if (button === Clutter.BUTTON_SECONDARY) {
                    this._togglePopup(`menu-${app.get_id()}`, btn, () => this._createAppMenuPopup(app));
                    return Clutter.EVENT_STOP;
                }
                if (button === Clutter.BUTTON_PRIMARY && isPinned) {
                    const [sx] = event.get_coords();
                    dragStartX = sx;
                    dragged = false;
                    cleanupDrag();
                    activeDragBtn = btn;
                    try {
                        this._appsBox.set_child_above_sibling(btn, null);
                    } catch {
                        // ignore
                    }
                    dragMotionId = global.stage.connect('motion-event', (_st, ev) => {
                        const [mx] = ev.get_coords();
                        const dx = mx - dragStartX;
                        if (Math.abs(dx) > 6) {
                            dragged = true;
                            btn.translation_x = dx;
                            btn.translation_y = -9;
                            btn.scale_x = 1.18;
                            btn.scale_y = 1.18;
                            const targetIdx = Math.max(0, Math.min(pinnedBtns.length - 1, pinnedIndex + Math.round(dx / slotWidth)));
                            for (let j = 0; j < pinnedBtns.length; j++) {
                                if (j === pinnedIndex)
                                    continue;
                                let shift = 0;
                                if (targetIdx > pinnedIndex && j > pinnedIndex && j <= targetIdx)
                                    shift = -slotWidth;
                                else if (targetIdx < pinnedIndex && j < pinnedIndex && j >= targetIdx)
                                    shift = slotWidth;
                                pinnedBtns[j].translation_x = shift;
                            }
                        }
                        return Clutter.EVENT_STOP;
                    });
                    dragReleaseId = global.stage.connect('button-release-event', (_st, ev) => {
                        const [rx] = ev.get_coords();
                        const dx = rx - dragStartX;
                        const wasDragged = dragged;
                        cleanupDrag();
                        for (const b of pinnedBtns) {
                            b.translation_x = 0;
                            b.translation_y = 0;
                            b.scale_x = 1.0;
                            b.scale_y = 1.0;
                        }
                        if (wasDragged) {
                            const deltaSlots = Math.round(dx / slotWidth);
                            const allFavIds = favMgr.getFavorites().map(a => a.get_id());
                            const curPos = allFavIds.indexOf(app.get_id());
                            if (curPos >= 0 && deltaSlots !== 0) {
                                const newPos = Math.max(0, Math.min(allFavIds.length - 1, curPos + deltaSlots));
                                favMgr.moveFavoriteToPos(app.get_id(), newPos);
                            }
                            this._rebuildDockApps();
                        } else {
                            this._springPop(btn, 1.24);
                            app.activate();
                        }
                        dragStartX = null;
                        return Clutter.EVENT_STOP;
                    });
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            });

            if (!isPinned) {
                btn.connect('clicked', () => {
                    this._springPop(btn, 1.24);
                    app.activate();
                });
            }

            this._appsBox.add_child(btn);
        };

        // 1. Pinned apps (draggable with smooth neighbor-shifting!)
        const pinnedSlice = favs.slice(0, MAX_DOCK_APPS);
        for (let i = 0; i < pinnedSlice.length; i++)
            addAppIcon(pinnedSlice[i], true, i);

        // Optional Mail Web App button (configured in Extensions → Calm Island Prefs)
        const mailUrl = this._settings?.get_string('mail-app-url')?.trim() ?? '';
        if (mailUrl) {
            const mailBtn = new St.Button({
                style_class: 'ci-dock-app-btn',
                reactive: true,
                can_focus: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._prepPivot(mailBtn);
            const mailSlot = new St.Widget({
                width: 40,
                height: 40,
                layout_manager: new Clutter.BinLayout(),
                y_align: Clutter.ActorAlign.CENTER,
                x_align: Clutter.ActorAlign.CENTER,
            });
            const mailBadge = new St.Bin({
                style_class: 'ci-titan-badge',
                width: 30,
                height: 30,
                y_align: Clutter.ActorAlign.CENTER,
                x_align: Clutter.ActorAlign.CENTER,
            });
            mailBadge.set_child(symIcon('mail-unread-symbolic', 18, 'ci-icon-accent'));
            mailSlot.add_child(mailBadge);
            mailBtn.set_child(mailSlot);
            mailBtn.connect('enter-event', () => {
                if (activeDragBtn)
                    return Clutter.EVENT_PROPAGATE;
                mailBtn.ease({scale_x: 1.22, scale_y: 1.22, translation_y: -7, duration: 180, mode: Clutter.AnimationMode.EASE_OUT_BACK});
                return Clutter.EVENT_PROPAGATE;
            });
            mailBtn.connect('leave-event', () => {
                if (activeDragBtn)
                    return Clutter.EVENT_PROPAGATE;
                mailBtn.ease({scale_x: 1.0, scale_y: 1.0, translation_y: 0, duration: 200, mode: Clutter.AnimationMode.EASE_OUT_CUBIC});
                return Clutter.EVENT_PROPAGATE;
            });
            mailBtn.connect('clicked', () => {
                this._springPop(mailBtn, 1.24);
                launchTitanMail(mailUrl);
            });
            this._appsBox.add_child(mailBtn);
        }

        // 3. Running-only (unpinned) apps separated cleanly on the RIGHT
        if (runningOnly.length > 0) {
            this._appsBox.add_child(vDivider());
            for (const app of runningOnly.slice(0, 6))
                addAppIcon(app, false, -1);
        }

        this._positionDock();
    }

    _bindSignals() {
        this._connect(Main.layoutManager, 'monitors-changed', () => {
            this._positionTopHoverZone();
            this._positionIsland();
            this._positionDock();
            this._updateIslandVisibility();
            this._syncDockAutoHide(true);
        });
        this._connect(Main.overview, 'showing', () => {
            this._closePopup();
            if (this._overviewControls)
                this._overviewControls.add_style_class_name('ci-overview-active');
            this._setTopBarVisible(true);
            this._updateIslandVisibility(true);
            this._setDockVisible(true);
        });
        this._connect(Main.overview, 'hiding', () => {
            if (this._overviewControls)
                this._overviewControls.remove_style_class_name('ci-overview-active');
            if (!this._topBarForced)
                this._setTopBarVisible(false);
            this._updateIslandVisibility(this._topBarForced);
            this._syncDockAutoHide();
        });
        this._connect(Shell.AppSystem.get_default(), 'app-state-changed', () => {
            this._scheduleRebuildDockApps();
            this._requestDockSync(180);
        });
        this._connect(Shell.WindowTracker.get_default(), 'notify::focus-app', () => {
            this._scheduleRebuildDockApps();
            this._updateIslandVisibility();
            this._requestDockSync(160);
        });
        this._connect(global.display, 'notify::focus-window', () => {
            this._updateIslandVisibility();
            this._requestDockSync(160);
        });
        this._connect(global.display, 'in-fullscreen-changed', () => {
            this._updateIslandVisibility();
            this._requestDockSync(120);
        });
        this._connect(global.display, 'window-created', () => {
            if (!this._isPointerInBottomBand())
                this._dockHovered = false;
            this._requestDockSync(280);
        });
    }

    // ─── Telemetry, Network, Audio & Battery Polling ─────────────────────
    _refreshStats() {
        const statText = readTextFile('/proc/stat');
        const parts = (statText.split('\n')[0] ?? '').trim().split(/\s+/).slice(1).map(Number);
        if (parts.length >= 4 && parts.every(n => !Number.isNaN(n))) {
            const idle = parts[3] + (parts[4] ?? 0);
            const total = parts.reduce((a, b) => a + b, 0);
            if (this._prevCpu) {
                const dTotal = total - this._prevCpu.total;
                const dIdle = idle - this._prevCpu.idle;
                const pct = dTotal > 0 ? Math.round(((dTotal - dIdle) / dTotal) * 100) : 0;
                this._latestStats.cpu = Math.max(0, Math.min(100, pct));
                this._cpuHistory.push(this._latestStats.cpu);
                if (this._cpuHistory.length > 24)
                    this._cpuHistory.shift();
                this._miniCpuHistory.push(this._latestStats.cpu);
                if (this._miniCpuHistory.length > 14)
                    this._miniCpuHistory.shift();
            }
            this._prevCpu = {total, idle};
        }

        const memText = readTextFile('/proc/meminfo');
        const totalMatch = memText.match(/^MemTotal:\s+(\d+)/m);
        const availMatch = memText.match(/^MemAvailable:\s+(\d+)/m);
        if (totalMatch && availMatch) {
            const totalKb = Number(totalMatch[1]);
            const availKb = Number(availMatch[1]);
            const usedKb = Math.max(0, totalKb - availKb);
            this._latestStats.ramPct = totalKb > 0 ? Math.round((usedKb / totalKb) * 100) : 0;
            this._latestStats.ramUsedGiB = formatGiB(usedKb);
        }

        runCmdAsync(['df', '-BG', '--output=avail,pcent', '/'], (ok, out) => {
            if (ok) {
                const lines = out.split('\n').map(l => l.trim()).filter(Boolean);
                if (lines.length >= 2) {
                    const cols = lines[1].split(/\s+/);
                    if (cols.length >= 2) {
                        this._latestStats.diskFreeValue = `${cols[0].replace('G', '')} GB`;
                        this._latestStats.diskUsedPct = parseInt(cols[1].replace('%', ''), 10) || 0;
                    }
                }
            }
            this._updateStatLabels();
        });

        runCmdAsync(['ps', '-eo', 'comm,%cpu,%mem', '--sort=-%cpu', '--no-headers'], (ok, out) => {
            if (ok) {
                this._latestStats.procs = out.split('\n')
                    .map(l => l.trim().split(/\s+/))
                    .filter(p => p.length >= 3)
                    .slice(0, 5)
                    .map(p => ({
                        name: p[0],
                        cpu: parseFloat(p[1]) || 0,
                        mem: parseFloat(p[2]) || 0,
                    }));
            }
        });

        this._updateStatLabels();
    }

    _updateStatLabels() {
        if (!this._cpuLabel || !this._ramPctLabel || !this._diskValLabel)
            return;
        this._diskValLabel.set_text(this._latestStats.diskFreeValue);
        this._ramPctLabel.set_text(`${this._latestStats.ramPct}%`);
        this._ramGiBLabel.set_text(`${this._latestStats.ramUsedGiB}G`);
        this._cpuLabel.set_text(`${this._latestStats.cpu}%`);

        this._miniSpark?.queue_repaint();
        this._popupSpark?.queue_repaint();
        this._positionDock();
    }

    _refreshNetworkAndPower() {
        runCmdAsync(['/usr/bin/nmcli', 'radio', 'wifi'], (ok, out) => {
            if (ok)
                this._wifiOn = out.trim() === 'enabled';
        });
        runCmdAsync(['/usr/bin/nmcli', '-t', '-f', 'ACTIVE,SSID', 'dev', 'wifi'], (ok, out) => {
            if (!ok)
                return;
            const active = out.split('\n').find(l => l.startsWith('yes:'));
            this._wifiSsid = active ? active.slice(4).trim() : '';
        });
        runCmdAsync(['/usr/bin/bluetoothctl', 'show'], (ok, out) => {
            if (ok)
                this._btOn = /Powered:\s*yes/i.test(out);
        });
        const prof = readTextFile('/sys/firmware/acpi/platform_profile').trim();
        if (prof)
            this._powerProfile = prof;
    }

    _setPowerProfile(mode) {
        this._powerProfile = mode;
        runCmdAsync(['/usr/bin/pkexec', '/bin/sh', '-c', `echo ${mode} > /sys/firmware/acpi/platform_profile`], () => {
            const prof = readTextFile('/sys/firmware/acpi/platform_profile').trim();
            if (prof)
                this._powerProfile = prof;
        });
    }

    _refreshDevPorts() {
        runCmdAsync(['ss', '-tln'], (ok, out) => {
            if (!ok)
                return;
            const found = new Set();
            for (const line of out.split('\n')) {
                const m = line.match(/:(\d+)\s/);
                if (m) {
                    const port = parseInt(m[1], 10);
                    if (DEV_PORTS.includes(port))
                        found.add(port);
                }
            }
            this._devPorts = Array.from(found).sort((a, b) => a - b);
            if (this._devLabel && this._devDot) {
                if (this._devPorts.length > 0) {
                    this._devLabel.set_text(`${this._devPorts.length} ${this._devPorts.length === 1 ? 'port' : 'ports'}`);
                    this._devDot.style_class = 'ci-dot ci-dot-ok';
                } else {
                    this._devLabel.set_text('Dev');
                    this._devDot.style_class = 'ci-dot ci-dot-idle';
                }
            }
            this._positionDock();
        });
    }

    _refreshAudio() {
        runCmdAsync(['/usr/bin/wpctl', 'get-volume', '@DEFAULT_AUDIO_SOURCE@'], (ok, out) => {
            if (!ok || !out)
                return;
            const muted = out.includes('[MUTED]');
            const m = out.match(/([\d.]+)/);
            this._micMuted = muted;
            this._micVol = m ? Math.round(parseFloat(m[1]) * 100) : 0;
        });
        runCmdAsync(['/usr/bin/wpctl', 'get-volume', '@DEFAULT_AUDIO_SINK@'], (ok, out) => {
            if (!ok || !out)
                return;
            const muted = out.includes('[MUTED]');
            const m = out.match(/([\d.]+)/);
            const pct = m ? Math.round(parseFloat(m[1]) * 100) : 0;
            this._spkMuted = muted;
            this._spkVol = pct;
            this._syncVolumeIcon();
        });
    }

    _syncVolumeIcon() {
        if (!this._volIcon)
            return;
        const muted = this._spkMuted;
        const pct = this._spkVol;
        this._volIcon.icon_name = muted || pct === 0
            ? 'audio-volume-muted-symbolic'
            : pct < 40
                ? 'audio-volume-low-symbolic'
                : pct < 75
                    ? 'audio-volume-medium-symbolic'
                    : 'audio-volume-high-symbolic';
    }

    _setSystemVolumePct(pct, immediate = false) {
        const clamped = Math.max(0, Math.min(100, Math.round(pct)));
        this._spkVol = clamped;
        if (clamped > 0)
            this._spkMuted = false;
        this._syncVolumeIcon();

        const apply = () => {
            runCmdAsync(['/usr/bin/wpctl', 'set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', `${clamped}%`], () => {});
        };
        if (immediate) {
            if (this._volThrottleId) {
                GLib.source_remove(this._volThrottleId);
                this._volThrottleId = 0;
            }
            apply();
            return;
        }
        if (!this._volThrottleId) {
            this._volThrottleId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60, () => {
                this._volThrottleId = 0;
                apply();
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _refreshBrightness() {
        try {
            const scale = Main.brightnessManager?.globalScale;
            if (scale && Number.isFinite(scale.value)) {
                this._brightnessPct = Math.max(5, Math.min(100, Math.round(scale.value * 100)));
                return;
            }
        } catch {
            // fallback to sysfs read
        }
        const blDir = findFirstSysfsDir('/sys/class/backlight');
        if (blDir) {
            const cur = parseFloat(readTextFile(`${blDir}/brightness`).trim());
            const max = parseFloat(readTextFile(`${blDir}/max_brightness`).trim());
            if (Number.isFinite(cur) && Number.isFinite(max) && max > 0)
                this._brightnessPct = Math.max(5, Math.min(100, Math.round((cur / max) * 100)));
        }
    }

    _setBrightnessPct(pct) {
        const clamped = Math.max(5, Math.min(100, Math.round(pct)));
        this._brightnessPct = clamped;
        try {
            const scale = Main.brightnessManager?.globalScale;
            if (scale) {
                scale.value = clamped / 100;
                return;
            }
        } catch {
            // fallback ignored if unavailable
        }
    }

    _refreshBattery() {
        const base = findFirstSysfsDir('/sys/class/power_supply', 'BAT');
        if (!base) {
            this._batBtn.visible = false;
            return;
        }
        const cap = readTextFile(`${base}/capacity`).trim();
        const status = readTextFile(`${base}/status`).trim();
        if (!cap) {
            this._batBtn.visible = false;
            return;
        }
        const pct = parseInt(cap, 10);
        this._batteryPct = Number.isNaN(pct) ? 0 : pct;
        this._batteryCharging = /charging|full/i.test(status);
        this._batBtn.visible = true;
        this._updateAppleBatteryWidget();
    }

    _refreshWeather() {
        runCmdAsync(['curl', '-fsS', '--max-time', '4', 'https://wttr.in/?format=%t|%C|%h|%w'], (ok, out) => {
            if (!ok || !out)
                return;
            const [temp, cond, hum, wind] = out.split('|').map(s => (s ?? '').trim());
            if (temp && temp.length <= 10) {
                this._weatherText = temp.replace('+', '').trim();
                this._weatherDetail = [cond, hum ? `Humidity ${hum}` : '', wind ? `Wind ${wind}` : '']
                    .filter(Boolean)
                    .join('  ·  ');
                if (this._weatherLabel)
                    this._weatherLabel.set_text(this._weatherText);
                this._positionDock();
            }
        });
    }

    _refreshClock() {
        if (!this._clockLabel)
            return;
        const now = GLib.DateTime.new_now_local();
        this._clockLabel.set_text(now.format('%a %d  %H:%M'));
        this._positionDock();
    }

    // ─── Generic Reusable Draggable Slider (Volume & Brightness!) ────────
    _createDraggableSlider(trackWidth, initialPct, fillClass, onPctUpdate, onPctRelease = null) {
        const wrap = new St.Widget({
            style_class: 'ci-drag-slider',
            width: trackWidth,
            height: 26,
            reactive: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const track = new St.Widget({style_class: 'ci-drag-track', width: trackWidth, height: 8});
        track.set_position(0, 9);

        const fill = new St.Widget({style_class: `ci-drag-fill ${fillClass}`, height: 8});
        fill.set_position(0, 9);

        const knob = new St.Widget({style_class: 'ci-drag-knob', width: 18, height: 18});

        const renderPct = pct => {
            const clamped = Math.max(0, Math.min(100, pct));
            const px = Math.round((clamped / 100) * trackWidth);
            fill.set_width(Math.max(6, px));
            const knobX = Math.max(0, Math.min(trackWidth - 18, px - 9));
            knob.set_position(knobX, 4);
        };
        renderPct(initialPct);

        const pctFromEvent = event => {
            const [ex] = event.get_coords();
            const [tx] = wrap.get_transformed_position();
            return Math.max(0, Math.min(100, Math.round(((ex - tx) / trackWidth) * 100)));
        };

        let motionId = 0;
        let releaseId = 0;
        const stopDrag = () => {
            if (motionId) {
                try {
                    global.stage.disconnect(motionId);
                } catch {
                    // ignore
                }
                motionId = 0;
            }
            if (releaseId) {
                try {
                    global.stage.disconnect(releaseId);
                } catch {
                    // ignore
                }
                releaseId = 0;
            }
            if (this._dragCleanup === stopDrag)
                this._dragCleanup = null;
        };

        wrap.connect('button-press-event', (_actor, event) => {
            stopDrag();
            if (this._dragCleanup)
                this._dragCleanup();
            this._dragCleanup = stopDrag;

            const pct = pctFromEvent(event);
            renderPct(pct);
            onPctUpdate?.(pct);

            // Capture pointer smoothly on stage so fast drags NEVER drop off the track!
            motionId = global.stage.connect('motion-event', (_st, ev) => {
                const p = pctFromEvent(ev);
                renderPct(p);
                onPctUpdate?.(p);
                return Clutter.EVENT_STOP;
            });
            releaseId = global.stage.connect('button-release-event', (_st, ev) => {
                const p = pctFromEvent(ev);
                renderPct(p);
                stopDrag();
                if (onPctRelease)
                    onPctRelease(p);
                else
                    onPctUpdate?.(p);
                return Clutter.EVENT_STOP;
            });
            return Clutter.EVENT_STOP;
        });

        wrap.add_child(track);
        wrap.add_child(fill);
        wrap.add_child(knob);
        return {widget: wrap, renderPct};
    }

    _createDraggableVolumeSlider(trackWidth = 220, onPctUpdate = null) {
        return this._createDraggableSlider(
            trackWidth,
            this._spkMuted ? 0 : this._spkVol,
            'ci-drag-fill-vol',
            pct => {
                this._setSystemVolumePct(pct, false);
                onPctUpdate?.(pct);
            },
            pct => {
                this._setSystemVolumePct(pct, true);
                onPctUpdate?.(pct);
            }
        );
    }

    _createDraggableBrightnessSlider(trackWidth = 220, onPctUpdate = null) {
        return this._createDraggableSlider(
            trackWidth,
            this._brightnessPct,
            'ci-drag-fill-bright',
            pct => {
                const clamped = Math.max(5, pct);
                this._setBrightnessPct(clamped);
                onPctUpdate?.(clamped);
            }
        );
    }

    // ─── Non-Flickering Popup Lifecycle ──────────────────────────────────
    _closePopup() {
        if (this._dragCleanup) {
            try {
                this._dragCleanup();
            } catch {
                // ignore
            }
            this._dragCleanup = null;
        }
        if (this._modalGrab) {
            try {
                Main.popModal(this._modalGrab);
            } catch {
                // ignore
            }
            this._modalGrab = null;
        }
        if (this._popupKeyId) {
            try {
                global.stage.disconnect(this._popupKeyId);
            } catch {
                // ignore
            }
            this._popupKeyId = 0;
        }
        this._popupSpark = null;
        if (this._activePopup) {
            const old = this._activePopup;
            this._activePopup = null;
            this._activePopupKey = null;
            this._activePopupAnchor = null;
            try {
                if (this._modalContainer)
                    this._modalContainer.remove_child(old);
                else
                    Main.layoutManager.removeChrome(old);
            } catch {
                // ignore
            }
            old.destroy();
        }
        if (this._popupDismissLayer) {
            const layer = this._popupDismissLayer;
            this._popupDismissLayer = null;
            try {
                if (this._modalContainer)
                    this._modalContainer.remove_child(layer);
                else
                    Main.layoutManager.removeChrome(layer);
            } catch {
                // ignore
            }
            layer.destroy();
        }
        if (this._modalContainer) {
            const mc = this._modalContainer;
            this._modalContainer = null;
            try {
                Main.layoutManager.removeChrome(mc);
            } catch {
                // ignore
            }
            mc.destroy();
        }
        this._updateIslandVisibility();
        this._syncDockAutoHide();
    }

    _togglePopup(key, anchor, builder) {
        if (this._activePopupKey === key) {
            this._closePopup();
            return;
        }
        this._closePopup();

        if (key !== 'media' && key !== 'search')
            this._setDockVisible(true, true);

        const m = Main.layoutManager.primaryMonitor;
        if (!m)
            return;

        const isSearch = key === 'search';
        const modalContainer = isSearch
            ? new St.Widget({style_class: 'ci-dismiss-layer', reactive: true})
            : null;
        if (modalContainer) {
            modalContainer.set_position(m.x, m.y);
            modalContainer.set_size(m.width, m.height);
            Main.layoutManager.addTopChrome(modalContainer, {
                affectsStruts: false,
                trackFullscreen: true,
            });
            this._modalContainer = modalContainer;
        }

        const dismissLayer = new St.Widget({
            style_class: 'ci-dismiss-layer',
            reactive: true,
        });
        dismissLayer.set_position(isSearch ? 0 : m.x, isSearch ? 0 : m.y);
        dismissLayer.set_size(m.width, m.height);
        dismissLayer.connect('button-press-event', () => {
            this._closePopup();
            return Clutter.EVENT_STOP;
        });
        if (modalContainer)
            modalContainer.add_child(dismissLayer);
        else
            Main.layoutManager.addTopChrome(dismissLayer, {affectsStruts: false, trackFullscreen: true});
        this._popupDismissLayer = dismissLayer;

        const card = builder();
        const extra = (key === 'media' || key === 'search') ? 'ci-popup-card ci-island-card' : 'ci-popup-card';
        card.add_style_class_name(extra);
        card.reactive = true;
        if (modalContainer)
            modalContainer.add_child(card);
        else
            Main.layoutManager.addTopChrome(card, {affectsStruts: false, trackFullscreen: true});

        const [ax, ay] = anchor.get_transformed_position();
        const [aw, ah] = anchor.get_transformed_size();
        const [, cw] = card.get_preferred_width(-1);
        const [, ch] = card.get_preferred_height(-1);

        let x = Math.round(ax + aw / 2 - cw / 2);
        x = Math.max(m.x + 14, Math.min(x, m.x + m.width - cw - 14));
        const fromTop = ay < m.y + m.height / 2;
        const y = fromTop
            ? Math.round(ay + ah + 10)
            : Math.round(m.y + m.height - DOCK_HEIGHT - DOCK_BOTTOM_MARGIN - ch - 14);

        card.set_position(isSearch ? x - m.x : x, isSearch ? y - m.y : y);
        card.opacity = 0;
        card.translation_y = fromTop ? -10 : 12;
        card.ease({
            opacity: 255,
            translation_y: 0,
            duration: 165,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });

        this._activePopup = card;
        this._activePopupKey = key;
        this._activePopupAnchor = anchor;

        if (card._autoFocusEntry && modalContainer) {
            const entry = card._autoFocusEntry;
            try {
                // Pushing modal on modalContainer lets BOTH dismissLayer AND card receive clicks!
                this._modalGrab = Main.pushModal(modalContainer, {
                    actionMode: Shell.ActionMode.POPUP,
                });
            } catch {
                this._modalGrab = null;
            }
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                try {
                    entry.grab_key_focus();
                    global.stage.set_key_focus(entry.get_clutter_text());
                } catch {
                    // ignore
                }
                return GLib.SOURCE_REMOVE;
            });
        }

        this._popupKeyId = global.stage.connect('key-press-event', (_stage, event) => {
            if (event.get_key_symbol() === Clutter.KEY_Escape) {
                this._closePopup();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _reopenPopup(key) {
        if (!this._activePopupAnchor)
            return;
        const anchor = this._activePopupAnchor;
        const builders = {
            control: () => this._createControlCenterPopup(),
            wifi: () => this._createWifiPopup(),
            volume: () => this._createVolumePopup(),
            calendar: () => this._createCalendarPopup(),
            weather: () => this._createWeatherPopup(),
            media: () => this._createMediaPopup(),
            search: () => this._createSearchPopup(),
            dev: () => this._createDevPopup(),
            stats: () => this._createStatsPopup(),
            assistant: () => this._createAssistantPopup(),
        };
        const fn = builders[key];
        if (!fn)
            return;
        this._activePopupKey = null;
        this._togglePopup(key, anchor, fn);
    }

    _createHeader(title, subtitle = '') {
        const hdr = hBox('ci-card-header');
        hdr.add_child(new St.Label({text: title, style_class: 'ci-card-title', y_align: Clutter.ActorAlign.CENTER}));
        if (subtitle) {
            hdr.add_child(new St.Label({
                text: subtitle,
                style_class: 'ci-card-subtitle',
                x_expand: true,
                x_align: Clutter.ActorAlign.END,
                y_align: Clutter.ActorAlign.CENTER,
            }));
        } else {
            hdr.add_child(new St.Widget({x_expand: true}));
        }
        const closeBtn = new St.Button({style_class: 'ci-close-btn', y_align: Clutter.ActorAlign.CENTER});
        closeBtn.set_child(symIcon('window-close-symbolic', 12, 'ci-icon-muted'));
        closeBtn.connect('clicked', () => this._closePopup());
        hdr.add_child(closeBtn);
        return hdr;
    }

    // ─── Dynamic Island Spotlight Search Popup ───────────────────────────
    _createSearchPopup() {
        const card = vBox('ci-card-inner ci-search-card');
        card.add_child(this._createHeader('Search Everything', 'Apps · Projects · Math · Web'));

        const entry = new St.Entry({
            style_class: 'ci-search-entry',
            hint_text: 'Search apps, projects, or type math…',
            can_focus: true,
            x_expand: true,
        });
        card._autoFocusEntry = entry;

        const resultsBox = vBox('ci-search-results');

        const populate = raw => {
            resultsBox.destroy_all_children();
            const q = raw.trim().toLowerCase();

            // 1. Safe Math Evaluation
            const mathAns = q ? tryEvalMath(raw) : null;
            if (mathAns !== null) {
                const mRow = new St.Button({style_class: 'ci-search-result ci-action-primary', label: `= ${mathAns}`});
                mRow.connect('clicked', () => this._closePopup());
                resultsBox.add_child(mRow);
            }

            // 2. Installed Apps (safely map Gio.AppInfo -> Shell.App!)
            const appSys = Shell.AppSystem.get_default();
            const installedInfos = appSys.get_installed() ?? [];
            const apps = [];
            for (const info of installedInfos) {
                try {
                    if (!info || (typeof info.should_show === 'function' && !info.should_show()))
                        continue;
                    const id = info.get_id?.();
                    const shellApp = id ? appSys.lookup_app(id) : null;
                    if (!shellApp)
                        continue;
                    const name = shellApp.get_name() ?? '';
                    const desc = shellApp.get_description?.() ?? '';
                    if (!q || name.toLowerCase().includes(q) || desc.toLowerCase().includes(q))
                        apps.push(shellApp);
                } catch {
                    // skip broken entry
                }
            }
            for (const app of apps.slice(0, q ? 5 : 4)) {
                const btn = new St.Button({style_class: 'ci-search-result', x_expand: true});
                const r = hBox('ci-seg-row');
                r.add_child(app.create_icon_texture(20));
                r.add_child(new St.Label({text: app.get_name(), style_class: 'ci-stat-val', y_align: Clutter.ActorAlign.CENTER}));
                btn.set_child(r);
                btn.connect('clicked', () => {
                    app.activate();
                    this._closePopup();
                });
                resultsBox.add_child(btn);
            }

            // 3. Scratch Projects
            const projects = scanScratchProjects()
                .filter(p => !q || p.name.toLowerCase().includes(q))
                .slice(0, 3);
            for (const proj of projects) {
                const btn = new St.Button({style_class: 'ci-search-result', x_expand: true});
                const r = hBox('ci-seg-row');
                r.add_child(symIcon('folder-code-symbolic', 16, 'ci-icon-accent'));
                r.add_child(new St.Label({text: proj.name, style_class: 'ci-stat-unit', y_align: Clutter.ActorAlign.CENTER}));
                btn.set_child(r);
                btn.connect('clicked', () => {
                    launchTerminal(proj.path);
                    this._closePopup();
                });
                resultsBox.add_child(btn);
            }

            // 4. Web search fallback
            if (q.length >= 2) {
                const webBtn = new St.Button({style_class: 'ci-search-result', x_expand: true});
                const r = hBox('ci-seg-row');
                r.add_child(symIcon('system-search-symbolic', 15, 'ci-icon-accent'));
                r.add_child(new St.Label({text: `Search web for "${raw.trim()}"`, style_class: 'ci-card-subtitle', y_align: Clutter.ActorAlign.CENTER}));
                webBtn.set_child(r);
                webBtn.connect('clicked', () => {
                    const encoded = encodeURIComponent(raw.trim());
                    launchApp([['/usr/bin/google-chrome', `https://www.google.com/search?q=${encoded}`]]);
                    this._closePopup();
                });
                resultsBox.add_child(webBtn);
            }
        };

        entry.get_clutter_text().connect('text-changed', () => populate(entry.get_text()));
        entry.get_clutter_text().connect('activate', () => {
            const first = resultsBox.get_first_child();
            if (first)
                first.emit('clicked', 1);
        });

        card.add_child(entry);
        card.add_child(resultsBox);
        populate('');
        return card;
    }

    // ─── Right-Click App Context Menu (Previews, New Window, Pin/Unpin, Close All) ───
    _createAppMenuPopup(app) {
        const wins = app.get_windows() ?? [];
        const favMgr = AppFavorites.getAppFavorites();
        const isPinned = favMgr.isFavorite(app.get_id());
        const card = vBox('ci-card-inner');
        card.add_child(this._createHeader(app.get_name(), `${wins.length} ${wins.length === 1 ? 'window' : 'windows'}`));

        if (wins.length > 0) {
            const row = hBox('ci-preview-row');
            for (const win of wins.slice(0, 3)) {
                const tile = vBox('ci-preview-tile');
                const thumbBtn = new St.Button({style_class: 'ci-preview-btn', reactive: true});
                const thumbWrap = new St.Bin({style_class: 'ci-preview-thumb', width: 150, height: 90});
                try {
                    const actor = win.get_compositor_private();
                    if (actor) {
                        thumbWrap.set_child(new Clutter.Clone({source: actor, width: 144, height: 84}));
                    } else {
                        thumbWrap.set_child(app.create_icon_texture(32));
                    }
                } catch {
                    thumbWrap.set_child(app.create_icon_texture(32));
                }
                thumbBtn.set_child(thumbWrap);
                thumbBtn.connect('clicked', () => {
                    Main.activateWindow(win);
                    this._closePopup();
                });

                const metaRow = hBox('ci-preview-meta');
                const rawTitle = win.get_title?.() || app.get_name();
                const shortTitle = rawTitle.length > 18 ? `${rawTitle.slice(0, 16)}…` : rawTitle;
                metaRow.add_child(new St.Label({text: shortTitle, style_class: 'ci-preview-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
                const closeWinBtn = new St.Button({style_class: 'ci-close-btn'});
                closeWinBtn.set_child(symIcon('window-close-symbolic', 11, 'ci-icon-muted'));
                closeWinBtn.connect('clicked', () => {
                    win.delete(global.get_current_time());
                    this._closePopup();
                });
                metaRow.add_child(closeWinBtn);

                tile.add_child(thumbBtn);
                tile.add_child(metaRow);
                row.add_child(tile);
            }
            card.add_child(row);
        }

        const actions = hBox('ci-media-controls');
        const newWinBtn = new St.Button({style_class: 'ci-action-btn ci-action-primary', label: 'New Window', x_expand: true});
        newWinBtn.connect('clicked', () => {
            try {
                app.open_new_window(-1);
            } catch {
                app.activate();
            }
            this._closePopup();
        });
        const pinBtn = new St.Button({
            style_class: isPinned ? 'ci-action-btn' : 'ci-action-btn ci-cc-active-soft',
            label: isPinned ? 'Unpin' : 'Pin',
            x_expand: true,
        });
        pinBtn.connect('clicked', () => {
            if (isPinned)
                favMgr.removeFavorite(app.get_id());
            else
                favMgr.addFavorite(app.get_id());
            this._rebuildDockApps();
            this._closePopup();
        });
        actions.add_child(newWinBtn);
        actions.add_child(pinBtn);
        card.add_child(actions);

        if (wins.length > 0) {
            const closeAllBtn = new St.Button({
                style_class: 'ci-action-btn ci-action-danger ci-full-btn',
                label: wins.length === 1 ? 'Close Window' : `Close All ${wins.length} Windows`,
            });
            closeAllBtn.connect('clicked', () => {
                const t = global.get_current_time();
                for (const w of wins)
                    w.delete(t);
                this._closePopup();
            });
            card.add_child(closeAllBtn);
        }
        return card;
    }

    // ─── Dedicated Wi-Fi Options Popup (Zero Glitch, Cached Instant!) ───
    _createWifiPopup() {
        const card = vBox('ci-card-inner ci-wifi-card');
        card.add_child(this._createHeader('Wi-Fi Networks', this._wifiOn ? (this._wifiSsid || 'On') : 'Off'));

        const toggleBtn = new St.Button({
            style_class: this._wifiOn ? 'ci-action-btn ci-action-primary ci-full-btn' : 'ci-action-btn ci-full-btn',
            label: this._wifiOn ? 'Turn Wi-Fi Off' : 'Turn Wi-Fi On',
        });
        toggleBtn.connect('clicked', () => {
            const next = this._wifiOn ? 'off' : 'on';
            runCmdAsync(['/usr/bin/nmcli', 'radio', 'wifi', next], () => {
                this._wifiOn = !this._wifiOn;
                if (!this._wifiOn)
                    this._wifiSsid = '';
                this._reopenPopup('wifi');
            });
        });
        card.add_child(toggleBtn);

        const listBox = vBox('ci-wifi-list');
        card.add_child(listBox);

        const renderNets = out => {
            if (this._activePopupKey !== 'wifi')
                return;
            listBox.destroy_all_children();
            const seen = new Set();
            const nets = [];
            for (const line of out.split('\n')) {
                if (!line.trim())
                    continue;
                const parts = splitNmcliEscaped(line);
                if (parts.length < 3)
                    continue;
                const active = parts[0] === 'yes';
                const signal = parts[1] || '0';
                const ssid = parts.slice(2).join(':').trim();
                if (!ssid || seen.has(ssid))
                    continue;
                seen.add(ssid);
                nets.push({active, signal, ssid});
            }
            if (nets.length === 0) {
                listBox.add_child(new St.Label({text: 'No Wi-Fi networks found.', style_class: 'ci-card-subtitle'}));
                return;
            }
            nets.sort((a, b) => (b.active - a.active) || (parseInt(b.signal, 10) - parseInt(a.signal, 10)));
            for (const net of nets.slice(0, 5)) {
                const row = new St.Button({
                    style_class: net.active ? 'ci-cc-tile ci-cc-active' : 'ci-cc-tile',
                    x_expand: true,
                });
                const inner = hBox('ci-proc-row');
                inner.add_child(symIcon('network-wireless-symbolic', 14, net.active ? 'ci-icon-accent' : 'ci-icon-muted'));
                inner.add_child(new St.Label({text: net.ssid, style_class: 'ci-stat-val', x_expand: true}));
                inner.add_child(new St.Label({text: `${net.signal}%`, style_class: 'ci-card-subtitle'}));
                row.set_child(inner);
                row.connect('clicked', () => {
                    runCmdAsync(['/usr/bin/nmcli', 'dev', 'wifi', 'connect', net.ssid], () => {
                        this._refreshNetworkAndPower();
                        this._closePopup();
                    });
                });
                listBox.add_child(row);
            }
        };

        if (this._wifiOn) {
            listBox.add_child(new St.Label({text: 'Loading networks…', style_class: 'ci-card-subtitle'}));
            runCmdAsync(['/usr/bin/nmcli', '-t', '-f', 'ACTIVE,SIGNAL,SSID', 'dev', 'wifi', 'list', '--rescan', 'no'], (ok, out) => {
                if (ok)
                    renderNets(out);
            });
        } else {
            listBox.add_child(new St.Label({text: 'Wi-Fi is turned off.', style_class: 'ci-card-subtitle'}));
        }

        const settingsBtn = new St.Button({style_class: 'ci-action-btn ci-full-btn', label: 'All Wi-Fi Settings'});
        settingsBtn.connect('clicked', () => {
            launchApp([['/usr/bin/gnome-control-center', 'wifi']]);
            this._closePopup();
        });
        card.add_child(settingsBtn);
        return card;
    }

    // ─── Dedicated Volume Slider Popup (Opened by Volume Icon!) ──────────
    _createVolumePopup() {
        const card = vBox('ci-card-inner');
        const pctLabel = new St.Label({
            text: this._spkMuted ? 'Muted' : `${this._spkVol}%`,
            style_class: 'ci-card-subtitle',
            x_expand: true,
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const hdr = hBox('ci-card-header');
        hdr.add_child(new St.Label({text: 'Volume', style_class: 'ci-card-title', y_align: Clutter.ActorAlign.CENTER}));
        hdr.add_child(pctLabel);
        const closeBtn = new St.Button({style_class: 'ci-close-btn', y_align: Clutter.ActorAlign.CENTER});
        closeBtn.set_child(symIcon('window-close-symbolic', 12, 'ci-icon-muted'));
        closeBtn.connect('clicked', () => this._closePopup());
        hdr.add_child(closeBtn);
        card.add_child(hdr);

        const row = hBox('ci-media-controls');
        const muteBtn = new St.Button({
            style_class: this._spkMuted ? 'ci-action-btn ci-action-danger' : 'ci-action-btn',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const muteIcon = symIcon(
            this._spkMuted ? 'audio-volume-muted-symbolic' : 'audio-volume-high-symbolic',
            18,
            'ci-icon'
        );
        muteBtn.set_child(muteIcon);

        const slider = this._createDraggableVolumeSlider(220, pct => {
            pctLabel.set_text(`${pct}%`);
            muteIcon.icon_name = pct === 0 ? 'audio-volume-muted-symbolic' : 'audio-volume-high-symbolic';
            muteBtn.style_class = 'ci-action-btn';
        });

        muteBtn.connect('clicked', () => {
            runCmdAsync(['/usr/bin/wpctl', 'set-mute', '@DEFAULT_AUDIO_SINK@', 'toggle'], () => {
                this._spkMuted = !this._spkMuted;
                this._syncVolumeIcon();
                pctLabel.set_text(this._spkMuted ? 'Muted' : `${this._spkVol}%`);
                muteIcon.icon_name = this._spkMuted ? 'audio-volume-muted-symbolic' : 'audio-volume-high-symbolic';
                muteBtn.style_class = this._spkMuted ? 'ci-action-btn ci-action-danger' : 'ci-action-btn';
                slider.renderPct(this._spkMuted ? 0 : this._spkVol);
            });
        });

        row.add_child(muteBtn);
        row.add_child(slider.widget);
        card.add_child(row);
        return card;
    }

    // ─── Native BOTTOM Control Center (Opened ONLY by Battery Icon!) ─────
    _createControlCenterPopup() {
        const card = vBox('ci-card-inner');
        card.add_child(this._createHeader('Control Center', `${this._batteryPct}%${this._batteryCharging ? ' Charging' : ''}`));

        const row1 = hBox('ci-media-controls');
        const wifiTile = new St.Button({
            style_class: this._wifiOn ? 'ci-cc-tile ci-cc-active' : 'ci-cc-tile',
            x_expand: true,
        });
        const wifiInner = vBox('ci-cc-inner');
        wifiInner.add_child(new St.Label({text: 'Wi-Fi', style_class: 'ci-cc-label'}));
        wifiInner.add_child(new St.Label({
            text: this._wifiOn ? (this._wifiSsid || 'Connected') : 'Off',
            style_class: 'ci-cc-sub',
        }));
        wifiTile.set_child(wifiInner);
        wifiTile.connect('clicked', () => {
            const next = this._wifiOn ? 'off' : 'on';
            runCmdAsync(['/usr/bin/nmcli', 'radio', 'wifi', next], () => {
                this._wifiOn = !this._wifiOn;
                if (!this._wifiOn)
                    this._wifiSsid = '';
                this._reopenPopup('control');
            });
        });

        const btTile = new St.Button({
            style_class: this._btOn ? 'ci-cc-tile ci-cc-active-soft' : 'ci-cc-tile',
            x_expand: true,
        });
        const btInner = vBox('ci-cc-inner');
        btInner.add_child(new St.Label({text: 'Bluetooth', style_class: 'ci-cc-label'}));
        btInner.add_child(new St.Label({text: this._btOn ? 'On' : 'Off', style_class: 'ci-cc-sub'}));
        btTile.set_child(btInner);
        btTile.connect('clicked', () => {
            const next = this._btOn ? 'off' : 'on';
            runCmdAsync(['/usr/bin/bluetoothctl', 'power', next], () => {
                this._btOn = !this._btOn;
                this._reopenPopup('control');
            });
        });
        row1.add_child(wifiTile);
        row1.add_child(btTile);
        card.add_child(row1);

        const row2 = hBox('ci-media-controls');
        const barTile = new St.Button({
            style_class: this._topBarForced ? 'ci-cc-tile ci-cc-active' : 'ci-cc-tile',
            label: this._topBarForced ? 'Top Bar Pinned' : 'Pin Top Bar',
            x_expand: true,
        });
        barTile.connect('clicked', () => {
            this._topBarForced = !this._topBarForced;
            this._setTopBarVisible(this._topBarForced);
            this._updateIslandVisibility(this._topBarForced);
            this._closePopup();
        });
        const settingsTile = new St.Button({
            style_class: 'ci-cc-tile',
            label: 'Settings',
            x_expand: true,
        });
        settingsTile.connect('clicked', () => {
            launchApp([['/usr/bin/gnome-control-center']]);
            this._closePopup();
        });
        row2.add_child(barTile);
        row2.add_child(settingsTile);
        card.add_child(row2);

        // Row 3: Do Not Disturb, Night Light & Keep Awake (Caffeine)
        const dndActive = this._notifSettings ? !this._notifSettings.get_boolean('show-banners') : false;
        const nightActive = this._colorSettings ? this._colorSettings.get_boolean('night-light-enabled') : false;
        const awakeActive = this._sessionSettings ? this._sessionSettings.get_uint('idle-delay') === 0 : false;
        const row3 = hBox('ci-media-controls');
        const dndTile = new St.Button({
            style_class: dndActive ? 'ci-cc-tile ci-cc-active-blush' : 'ci-cc-tile',
            label: dndActive ? 'DND On' : 'DND',
            x_expand: true,
        });
        dndTile.connect('clicked', () => {
            if (!this._notifSettings)
                return;
            this._notifSettings.set_boolean('show-banners', dndActive);
            this._reopenPopup('control');
        });
        const nightTile = new St.Button({
            style_class: nightActive ? 'ci-cc-tile ci-cc-active' : 'ci-cc-tile',
            label: nightActive ? 'Night On' : 'Night Light',
            x_expand: true,
        });
        nightTile.connect('clicked', () => {
            if (!this._colorSettings)
                return;
            this._colorSettings.set_boolean('night-light-enabled', !nightActive);
            this._reopenPopup('control');
        });
        const awakeTile = new St.Button({
            style_class: awakeActive ? 'ci-cc-tile ci-cc-active-soft' : 'ci-cc-tile',
            label: awakeActive ? 'Awake On' : 'Keep Awake',
            x_expand: true,
        });
        awakeTile.connect('clicked', () => {
            if (!this._sessionSettings)
                return;
            this._sessionSettings.set_uint('idle-delay', awakeActive ? 300 : 0);
            this._reopenPopup('control');
        });
        row3.add_child(dndTile);
        row3.add_child(nightTile);
        row3.add_child(awakeTile);
        card.add_child(row3);

        // 3 Performance Modes (backed by /sys/firmware/acpi/platform_profile)
        card.add_child(new St.Label({text: 'Performance Mode', style_class: 'ci-section-label'}));
        const modeRow = hBox('ci-media-controls');
        for (const mode of [
            {id: 'quiet', label: 'Quiet'},
            {id: 'balanced', label: 'Balanced'},
            {id: 'performance', label: 'Performance'},
        ]) {
            const active = this._powerProfile === mode.id
                || (mode.id === 'quiet' && this._powerProfile === 'low-power')
                || (mode.id === 'performance' && this._powerProfile === 'balanced-performance');
            const mBtn = new St.Button({
                style_class: active ? 'ci-cc-tile ci-cc-active-blush' : 'ci-cc-tile',
                label: mode.label,
                x_expand: true,
            });
            mBtn.connect('clicked', () => {
                this._setPowerProfile(mode.id);
                this._reopenPopup('control');
            });
            modeRow.add_child(mBtn);
        }
        card.add_child(modeRow);

        // Draggable Volume Slider with LIVE percentage label!
        const volPctLabel = new St.Label({
            text: this._spkMuted ? 'Volume  ·  Muted' : `Volume  ·  ${this._spkVol}%`,
            style_class: 'ci-section-label',
        });
        card.add_child(volPctLabel);
        const volRow = hBox('ci-media-controls');
        const muteBtn = new St.Button({
            style_class: this._spkMuted ? 'ci-action-btn ci-action-danger' : 'ci-action-btn',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const muteIcon = symIcon(
            this._spkMuted ? 'audio-volume-muted-symbolic' : 'audio-volume-high-symbolic',
            16,
            'ci-icon'
        );
        muteBtn.set_child(muteIcon);

        const slider = this._createDraggableVolumeSlider(222, pct => {
            volPctLabel.set_text(`Volume  ·  ${pct}%`);
            muteIcon.icon_name = pct === 0 ? 'audio-volume-muted-symbolic' : 'audio-volume-high-symbolic';
            muteBtn.style_class = 'ci-action-btn';
        });

        muteBtn.connect('clicked', () => {
            runCmdAsync(['/usr/bin/wpctl', 'set-mute', '@DEFAULT_AUDIO_SINK@', 'toggle'], () => {
                this._spkMuted = !this._spkMuted;
                this._syncVolumeIcon();
                volPctLabel.set_text(this._spkMuted ? 'Volume  ·  Muted' : `Volume  ·  ${this._spkVol}%`);
                muteIcon.icon_name = this._spkMuted ? 'audio-volume-muted-symbolic' : 'audio-volume-high-symbolic';
                muteBtn.style_class = this._spkMuted ? 'ci-action-btn ci-action-danger' : 'ci-action-btn';
                slider.renderPct(this._spkMuted ? 0 : this._spkVol);
            });
        });

        volRow.add_child(muteBtn);
        volRow.add_child(slider.widget);
        card.add_child(volRow);

        // Draggable Display Brightness Slider with LIVE percentage label!
        this._refreshBrightness();
        const brightPctLabel = new St.Label({
            text: `Brightness  ·  ${this._brightnessPct}%`,
            style_class: 'ci-section-label',
        });
        card.add_child(brightPctLabel);
        const brightRow = hBox('ci-media-controls');
        const brightIcon = new St.Bin({style_class: 'ci-bright-icon-box', y_align: Clutter.ActorAlign.CENTER});
        brightIcon.set_child(symIcon('display-brightness-symbolic', 16, 'ci-icon-accent'));
        const brightSlider = this._createDraggableBrightnessSlider(222, pct => {
            brightPctLabel.set_text(`Brightness  ·  ${pct}%`);
        });
        brightRow.add_child(brightIcon);
        brightRow.add_child(brightSlider.widget);
        card.add_child(brightRow);

        // Expandable Power Menu (expands UPWARD next to Power button!)
        const powerDrawer = hBox('ci-power-drawer');
        powerDrawer.visible = false;
        const powerOptions = [
            {icon: 'weather-clear-night-symbolic', tip: 'Suspend', cmd: ['/usr/bin/systemctl', 'suspend']},
            {icon: 'drive-harddisk-symbolic', tip: 'Hibernate', cmd: ['/usr/bin/systemctl', 'hibernate']},
            {icon: 'changes-prevent-symbolic', tip: 'Lock', cmd: ['/usr/bin/loginctl', 'lock-session']},
            {icon: 'system-reboot-symbolic', tip: 'Reboot', cmd: ['/usr/bin/systemctl', 'reboot']},
            {icon: 'system-log-out-symbolic', tip: 'Logout', cmd: ['/usr/bin/gnome-session-quit', '--logout']},
        ];
        for (const opt of powerOptions) {
            const pBtn = new St.Button({style_class: 'ci-power-opt', x_expand: true});
            const col = vBox('ci-power-opt-col');
            col.add_child(symIcon(opt.icon, 16, 'ci-icon'));
            col.add_child(new St.Label({text: opt.tip, style_class: 'ci-power-opt-label'}));
            pBtn.set_child(col);
            pBtn.connect('clicked', () => {
                launchApp([opt.cmd]);
                this._closePopup();
            });
            powerDrawer.add_child(pBtn);
        }
        card.add_child(powerDrawer);

        const foot = hBox('ci-media-controls');
        const lockBtn = new St.Button({style_class: 'ci-action-btn', label: 'Lock', x_expand: true});
        lockBtn.connect('clicked', () => {
            launchApp([['/usr/bin/loginctl', 'lock-session']]);
            this._closePopup();
        });

        const powerBtn = new St.Button({style_class: 'ci-action-btn ci-action-danger', label: 'Power', x_expand: true});
        powerBtn.connect('clicked', () => {
            launchApp([['/usr/bin/gnome-session-quit', '--power-off']]);
            this._closePopup();
        });

        const expandPowerBtn = new St.Button({style_class: 'ci-action-btn', y_align: Clutter.ActorAlign.CENTER});
        const expandIcon = symIcon('pan-up-symbolic', 16, 'ci-icon-accent');
        expandPowerBtn.set_child(expandIcon);
        expandPowerBtn.connect('clicked', () => {
            const opening = !powerDrawer.visible;
            powerDrawer.visible = opening;
            expandIcon.icon_name = opening ? 'pan-down-symbolic' : 'pan-up-symbolic';
            if (opening) {
                powerDrawer.opacity = 0;
                powerDrawer.ease({opacity: 255, duration: 150, mode: Clutter.AnimationMode.EASE_OUT_CUBIC});
            }
            // Re-anchor bottom edge neatly so card expands UPWARD without shifting dock!
            const m = Main.layoutManager.primaryMonitor;
            if (m && this._activePopup) {
                const [, ch] = this._activePopup.get_preferred_height(-1);
                const [px] = this._activePopup.get_position();
                this._activePopup.set_position(px, Math.round(m.y + m.height - DOCK_HEIGHT - DOCK_BOTTOM_MARGIN - ch - 14));
            }
        });

        foot.add_child(lockBtn);
        foot.add_child(powerBtn);
        foot.add_child(expandPowerBtn);
        card.add_child(foot);
        return card;
    }

    _createCalendarPopup() {
        const now = GLib.DateTime.new_now_local();
        const card = vBox('ci-card-inner');
        card.add_child(this._createHeader(now.format('%B %Y'), now.format('%A')));
        card.add_child(new St.Label({text: now.format('%H:%M'), style_class: 'ci-cal-clock'}));

        const dayHdr = hBox('ci-cal-row');
        for (const d of ['S', 'M', 'T', 'W', 'T', 'F', 'S']) {
            dayHdr.add_child(new St.Label({text: d, style_class: 'ci-cal-dow', x_expand: true, x_align: Clutter.ActorAlign.CENTER}));
        }
        card.add_child(dayHdr);

        const year = now.get_year();
        const month = now.get_month();
        const today = now.get_day_of_month();
        const first = GLib.DateTime.new_local(year, month, 1, 12, 0, 0);
        const startDow = first.get_day_of_week() % 7;
        const daysInMonth = GLib.Date.get_days_in_month(month, year);

        let cur = 1 - startDow;
        for (let r = 0; r < 6 && cur <= daysInMonth; r++) {
            const row = hBox('ci-cal-row');
            for (let c = 0; c < 7; c++) {
                const valid = cur >= 1 && cur <= daysInMonth;
                row.add_child(new St.Label({
                    text: valid ? String(cur) : '',
                    style_class: cur === today ? 'ci-cal-day ci-cal-today' : 'ci-cal-day',
                    x_expand: true,
                    x_align: Clutter.ActorAlign.CENTER,
                    y_align: Clutter.ActorAlign.CENTER,
                }));
                cur++;
            }
            card.add_child(row);
        }

        const btn = new St.Button({style_class: 'ci-action-btn ci-full-btn', label: 'Open Clocks'});
        btn.connect('clicked', () => {
            launchApp([['/usr/bin/gnome-clocks']]);
            this._closePopup();
        });
        card.add_child(btn);
        return card;
    }

    _createWeatherPopup() {
        const card = vBox('ci-card-inner');
        card.add_child(this._createHeader('Weather', this._weatherText));
        card.add_child(new St.Label({text: this._weatherText, style_class: 'ci-big-stat'}));
        card.add_child(new St.Label({
            text: this._weatherDetail || 'Tap refresh to fetch latest local conditions.',
            style_class: 'ci-card-subtitle',
        }));
        const refBtn = new St.Button({style_class: 'ci-action-btn ci-action-primary ci-full-btn', label: 'Refresh Weather'});
        refBtn.connect('clicked', () => {
            this._refreshWeather();
            this._closePopup();
        });
        card.add_child(refBtn);
        return card;
    }

    _createMediaPopup() {
        const card = vBox('ci-card-inner');
        const camRow = hBox('ci-privacy-row');
        camRow.add_child(new St.Widget({
            style_class: this._cameraActive ? 'ci-cam-dot ci-cam-on' : 'ci-cam-dot ci-cam-off',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        camRow.add_child(new St.Label({
            text: this._cameraActive ? 'Camera is ON' : 'Camera is OFF',
            style_class: this._cameraActive ? 'ci-status-ok' : 'ci-status-amber',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        camRow.add_child(new St.Widget({x_expand: true}));
        camRow.add_child(new St.Label({
            text: this._micMuted ? 'Mic Muted' : 'Mic Live',
            style_class: this._micMuted ? 'ci-status-bad' : 'ci-card-subtitle',
            y_align: Clutter.ActorAlign.CENTER,
        }));

        card.add_child(this._createHeader('Dynamic Island', this._mprisPlaying ? 'Now Playing' : 'Idle'));

        const trackRow = hBox('ci-island-popup-track');
        trackRow.add_child(createSpotifyIcon(30));
        const metaCol = vBox('ci-island-popup-meta');
        metaCol.x_expand = true;
        metaCol.add_child(new St.Label({text: asString(this._mprisTitle, '') || 'Spotify', style_class: 'ci-media-title'}));
        metaCol.add_child(new St.Label({
            text: asString(this._mprisArtist, '') || 'Nothing playing — click Open Spotify',
            style_class: 'ci-card-subtitle',
        }));
        trackRow.add_child(metaCol);
        card.add_child(trackRow);

        if (this._mprisPlaying && this._mprisLengthUs > 0) {
            const pct = Math.max(0.02, Math.min(1, this._mprisPosUs / this._mprisLengthUs));
            const progWrap = vBox('ci-prog-wrap');
            const track = new St.Widget({style_class: 'ci-bar-track'});
            const fill = new St.Widget({style_class: 'ci-bar-fill ci-bar-spotify'});
            fill.set_width(Math.round(pct * 284));
            track.add_child(fill);
            progWrap.add_child(track);

            const times = hBox('ci-proc-row');
            times.add_child(new St.Label({text: formatDurationUs(this._mprisPosUs), style_class: 'ci-card-subtitle', x_expand: true}));
            times.add_child(new St.Label({text: formatDurationUs(this._mprisLengthUs), style_class: 'ci-card-subtitle'}));
            progWrap.add_child(times);
            card.add_child(progWrap);
        }

        const controls = hBox('ci-media-controls');
        const prevBtn = new St.Button({style_class: 'ci-action-btn', x_expand: true});
        prevBtn.set_child(symIcon('media-skip-backward-symbolic', 16, 'ci-icon'));
        const playBtn = new St.Button({style_class: 'ci-action-btn ci-action-spotify', x_expand: true});
        playBtn.set_child(symIcon(this._mprisPlaying ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic', 16, 'ci-icon'));
        const nextBtn = new St.Button({style_class: 'ci-action-btn', x_expand: true});
        nextBtn.set_child(symIcon('media-skip-forward-symbolic', 16, 'ci-icon'));

        prevBtn.connect('clicked', () => this._mprisAction('Previous'));
        playBtn.connect('clicked', () => {
            this._mprisAction('PlayPause');
            this._closePopup();
        });
        nextBtn.connect('clicked', () => this._mprisAction('Next'));
        controls.add_child(prevBtn);
        controls.add_child(playBtn);
        controls.add_child(nextBtn);
        card.add_child(controls);

        card.add_child(camRow);

        const bottomRow = hBox('ci-media-controls');
        const spotifyBtn = new St.Button({style_class: 'ci-action-btn ci-action-spotify', label: 'Open Spotify', x_expand: true});
        const barBtn = new St.Button({style_class: 'ci-action-btn', label: this._topBarForced ? 'Hide Top Bar' : 'Pin Top Bar', x_expand: true});
        spotifyBtn.connect('clicked', () => {
            launchSpotify();
            this._closePopup();
        });
        barBtn.connect('clicked', () => {
            this._topBarForced = !this._topBarForced;
            this._setTopBarVisible(this._topBarForced);
            this._updateIslandVisibility(this._topBarForced);
            this._closePopup();
        });
        bottomRow.add_child(spotifyBtn);
        bottomRow.add_child(barBtn);
        card.add_child(bottomRow);
        return card;
    }

    _createDevPopup() {
        const card = vBox('ci-card-inner');
        card.add_child(this._createHeader('Coding & Agents', `${this._devPorts.length} active`));

        card.add_child(new St.Label({text: 'Local dev servers', style_class: 'ci-section-label'}));
        if (this._devPorts.length === 0) {
            card.add_child(new St.Label({text: 'No common dev ports listening right now.', style_class: 'ci-card-subtitle'}));
        } else {
            const portRow = hBox('ci-media-controls');
            for (const port of this._devPorts.slice(0, 4)) {
                const pBtn = new St.Button({style_class: 'ci-action-btn ci-action-primary', label: `:${port}`, x_expand: true});
                pBtn.connect('clicked', () => {
                    launchApp([['/usr/bin/xdg-open', `http://localhost:${port}`]]);
                    this._closePopup();
                });
                portRow.add_child(pBtn);
            }
            card.add_child(portRow);
        }

        card.add_child(new St.Label({text: 'Recent projects', style_class: 'ci-section-label'}));
        const projects = scanScratchProjects();
        if (projects.length === 0) {
            card.add_child(new St.Label({text: 'No projects in scratch yet.', style_class: 'ci-card-subtitle'}));
        } else {
            for (const proj of projects.slice(0, 5)) {
                const row = new St.Button({style_class: 'ci-action-btn ci-project-btn', label: proj.name});
                row.connect('clicked', () => {
                    launchTerminal(proj.path);
                    this._closePopup();
                });
                card.add_child(row);
            }
        }

        const customName = this._settings?.get_string('custom-app-name')?.trim() ?? '';
        const customUrl = this._settings?.get_string('custom-app-url')?.trim() ?? '';
        if (customName && customUrl) {
            const customBtn = new St.Button({style_class: 'ci-action-btn ci-action-primary ci-full-btn', label: customName});
            customBtn.connect('clicked', () => {
                launchCustomUrl(customUrl);
                this._closePopup();
            });
            card.add_child(customBtn);
        }

        const actions = hBox('ci-media-controls');
        const termBtn = new St.Button({style_class: 'ci-action-btn', label: 'Terminal', x_expand: true});
        const agyBtn = new St.Button({style_class: 'ci-action-btn ci-action-primary', label: 'Antigravity', x_expand: true});
        termBtn.connect('clicked', () => {
            launchTerminal();
            this._closePopup();
        });
        agyBtn.connect('clicked', () => {
            launchAntigravity();
            this._closePopup();
        });
        actions.add_child(termBtn);
        actions.add_child(agyBtn);
        card.add_child(actions);
        return card;
    }

    _createStatsPopup() {
        const card = vBox('ci-card-inner');
        card.add_child(this._createHeader('Processor', `${this._latestStats.cpu}%`));

        const bigRow = hBox('ci-big-stat-row');
        bigRow.add_child(new St.Label({text: `${this._latestStats.cpu}%`, style_class: 'ci-big-stat', y_align: Clutter.ActorAlign.CENTER}));

        const chartWrap = new St.Bin({style_class: 'ci-sparkline-box', x_expand: true});
        this._popupSpark = createSparkline(210, 54, () => this._cpuHistory, {
            showGrid: true,
            lineWidth: 2.2,
            getPulseFn: () => 0.5 + 0.5 * Math.sin(this._animPhase * 1.3),
        });
        chartWrap.set_child(this._popupSpark);
        bigRow.add_child(chartWrap);
        card.add_child(bigRow);

        card.add_child(new St.Label({
            text: `Memory ${this._latestStats.ramPct}% (${this._latestStats.ramUsedGiB} GiB)  ·  ${this._latestStats.diskFreeValue} free (${this._latestStats.diskUsedPct}% used)`,
            style_class: 'ci-card-subtitle',
        }));

        card.add_child(new St.Label({text: 'Works the hardest', style_class: 'ci-section-label'}));
        const maxCpu = Math.max(10, ...this._latestStats.procs.map(p => p.cpu));
        for (const proc of this._latestStats.procs) {
            const wrap = vBox('ci-proc-item');
            const row = hBox('ci-proc-row');
            row.add_child(new St.Label({text: proc.name, style_class: 'ci-proc-name', x_expand: true}));
            row.add_child(new St.Label({text: `${proc.cpu.toFixed(1)}%`, style_class: 'ci-proc-val'}));
            wrap.add_child(row);

            const track = new St.Widget({style_class: 'ci-bar-track'});
            const fill = new St.Widget({
                style_class: proc.cpu >= 50 ? 'ci-bar-fill ci-bar-high' : proc.cpu >= 20 ? 'ci-bar-fill ci-bar-warm' : 'ci-bar-fill',
            });
            const pct = Math.max(6, Math.min(100, Math.round((proc.cpu / maxCpu) * 100)));
            fill.set_width(Math.round((pct / 100) * 284));
            track.add_child(fill);
            wrap.add_child(track);
            card.add_child(wrap);
        }

        const btn = new St.Button({style_class: 'ci-action-btn ci-full-btn', label: 'Open System Monitor'});
        btn.connect('clicked', () => {
            launchApp([['/usr/bin/gnome-system-monitor']]);
            this._closePopup();
        });
        card.add_child(btn);
        return card;
    }

    // ─── Standalone Antigravity Siri-Style Voice Assistant (F4) ──────────
    _voiceHelperPath() {
        return GLib.build_filenamev([this.path, 'voice_assistant.py']);
    }

    _speak(text) {
        runCmdAsync(['python3', this._voiceHelperPath(), '--speak', text], () => {});
    }

    _stopVoiceRecording(silent = false) {
        if (this._voiceRecProc) {
            try {
                this._voiceRecProc.force_exit();
            } catch {
                // ignore
            }
            this._voiceRecProc = null;
        }
        const wasListening = this._voiceListening;
        this._voiceListening = false;
        if (wasListening && !silent && this._assistantPill)
            this._assistantPill.remove_style_class_name('ci-assistant-listening');
    }

    _executeAssistantAction(parsed) {
        if (!parsed || typeof parsed !== 'object')
            return;
        if (parsed.reply)
            this._speak(parsed.reply);
        switch (parsed.action) {
        case 'spotify': launchSpotify(); break;
        case 'pxls': launchPxlsAdmin(this._settings?.get_string('custom-app-url')?.trim() ?? ''); break;
        case 'titan': launchTitanMail(this._settings?.get_string('mail-app-url')?.trim() ?? ''); break;
        case 'terminal': launchTerminal(); break;
        case 'search':
            this._togglePopup('search', this._islandContainer, () => this._createSearchPopup());
            return;
        case 'lock': launchApp([['/usr/bin/loginctl', 'lock-session']]); break;
        case 'mute':
        case 'unmute':
            runCmdAsync(['/usr/bin/wpctl', 'set-mute', '@DEFAULT_AUDIO_SINK@', 'toggle'], () => this._refreshAudio());
            break;
        case 'volume': this._setSystemVolumePct(parsed.value ?? 50, true); break;
        case 'brightness': this._setBrightnessPct(parsed.value ?? 75); break;
        case 'wifi_off': runCmdAsync(['/usr/bin/nmcli', 'radio', 'wifi', 'off'], () => this._refreshNetworkAndPower()); break;
        case 'wifi_on': runCmdAsync(['/usr/bin/nmcli', 'radio', 'wifi', 'on'], () => this._refreshNetworkAndPower()); break;
        case 'profile': this._setPowerProfile(parsed.value ?? 'balanced'); break;
        case 'night_light':
            if (this._colorSettings)
                this._colorSettings.set_boolean('night-light-enabled', !this._colorSettings.get_boolean('night-light-enabled'));
            break;
        case 'dnd':
            if (this._notifSettings)
                this._notifSettings.set_boolean('show-banners', !this._notifSettings.get_boolean('show-banners'));
            break;
        case 'caffeine':
            if (this._sessionSettings) {
                const cur = this._sessionSettings.get_uint('idle-delay');
                this._sessionSettings.set_uint('idle-delay', cur === 0 ? 300 : 0);
            }
            break;
        case 'antigravity':
            launchAntigravity();
            break;
        default:
            break;
        }
        this._closePopup();
    }

    _runVoiceCommand(rawText) {
        const text = (rawText ?? '').trim();
        if (!text)
            return;
        runCmdAsync(['python3', this._voiceHelperPath(), '--exec', text], (ok, out) => {
            if (!ok || !out) {
                launchAntigravity();
                this._closePopup();
                return;
            }
            try {
                this._executeAssistantAction(JSON.parse(out));
            } catch {
                launchAntigravity();
                this._closePopup();
            }
        });
    }

    _createAssistantPopup() {
        const card = vBox('ci-card-inner ci-assistant-card');
        card.add_child(this._createHeader('Antigravity', this._voiceListening ? 'Listening…' : 'Voice Assistant'));

        const orbWrap = new St.Bin({x_align: Clutter.ActorAlign.CENTER});
        const orbBtn = new St.Button({
            style_class: this._voiceListening ? 'ci-voice-orb ci-voice-orb-live' : 'ci-voice-orb',
            reactive: true,
        });
        orbBtn.set_child(symIcon(
            this._voiceListening ? 'media-playback-stop-symbolic' : 'audio-input-microphone-symbolic',
            26,
            'ci-icon-orb'
        ));
        orbWrap.set_child(orbBtn);
        card.add_child(orbWrap);

        const statusLbl = new St.Label({
            text: this._voiceStatus,
            style_class: 'ci-voice-status',
            x_align: Clutter.ActorAlign.CENTER,
        });
        card.add_child(statusLbl);

        orbBtn.connect('clicked', () => {
            if (this._voiceListening) {
                this._stopVoiceRecording(false);
                orbBtn.style_class = 'ci-voice-orb';
                statusLbl.set_text('Transcribing…');
                runCmdAsync(['python3', this._voiceHelperPath(), '--transcribe', VOICE_WAV_PATH], (ok, out) => {
                    try {
                        const res = JSON.parse(out || '{}');
                        if (ok && res.ok && res.text) {
                            this._voiceStatus = `"${res.text}"`;
                            statusLbl.set_text(this._voiceStatus);
                            this._runVoiceCommand(res.text);
                        } else {
                            this._voiceStatus = res.error || 'Voice needs GEMINI_API_KEY in ~/.config/calm-island/gemini_key';
                            statusLbl.set_text(this._voiceStatus);
                        }
                    } catch {
                        this._voiceStatus = 'Could not transcribe recording.';
                        statusLbl.set_text(this._voiceStatus);
                    }
                });
                return;
            }
            try {
                this._voiceRecProc = Gio.Subprocess.new(
                    ['/usr/bin/pw-record', '--rate', '16000', '--channels', '1', VOICE_WAV_PATH],
                    Gio.SubprocessFlags.STDERR_SILENCE
                );
                this._voiceListening = true;
                this._voiceStatus = 'Listening… tap orb to stop & run';
                this._assistantPill?.add_style_class_name('ci-assistant-listening');
                orbBtn.style_class = 'ci-voice-orb ci-voice-orb-live';
                statusLbl.set_text(this._voiceStatus);
            } catch {
                this._voiceStatus = 'Mic recording unavailable (pw-record). Type below instead.';
                statusLbl.set_text(this._voiceStatus);
            }
        });

        const cmdEntry = new St.Entry({
            style_class: 'ci-search-entry',
            hint_text: 'Type command: "spotify", "volume 40", "quiet"…',
            can_focus: true,
            x_expand: true,
        });
        cmdEntry.get_clutter_text().connect('activate', () => {
            this._runVoiceCommand(cmdEntry.get_text());
        });
        card.add_child(cmdEntry);

        const foot = hBox('ci-media-controls');
        const agyBtn = new St.Button({style_class: 'ci-action-btn ci-action-primary', label: 'Open Antigravity', x_expand: true});
        agyBtn.connect('clicked', () => {
            launchAntigravity();
            this._closePopup();
        });
        const stopBtn = new St.Button({style_class: 'ci-action-btn', label: 'Close', x_expand: true});
        stopBtn.connect('clicked', () => {
            this._stopVoiceRecording(false);
            this._closePopup();
        });
        foot.add_child(agyBtn);
        foot.add_child(stopBtn);
        card.add_child(foot);
        return card;
    }
}
