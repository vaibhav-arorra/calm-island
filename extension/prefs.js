// SPDX-License-Identifier: GPL-3.0-or-later
import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gdk from 'gi://Gdk';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

function readOsPrettyName() {
    try {
        const [ok, bytes] = GLib.file_get_contents('/etc/os-release');
        if (!ok)
            return 'Linux';
        const text = new TextDecoder('utf-8').decode(bytes);
        const m = text.match(/^PRETTY_NAME="?([^"\n]+)"?/m);
        return m ? m[1].trim() : 'Linux';
    } catch {
        return 'Linux';
    }
}

function getSessionType() {
    return GLib.getenv('XDG_SESSION_TYPE') || 'unknown';
}

export default class CalmIslandPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(580, 620);

        // ── Page 1: Settings ───────────────────────────────────────────────
        const page = new Adw.PreferencesPage({
            title: 'Settings',
            icon_name: 'preferences-desktop-theme-symbolic',
        });

        const appsGroup = new Adw.PreferencesGroup({
            title: 'Custom Web Apps',
            description: 'Optional standalone web apps launched inside their own window (no browser tabs).',
        });

        const customNameRow = new Adw.EntryRow({title: 'Dev Pill App Name'});
        customNameRow.set_text(settings.get_string('custom-app-name'));
        customNameRow.connect('changed', () => settings.set_string('custom-app-name', customNameRow.get_text().trim()));

        const customUrlRow = new Adw.EntryRow({title: 'Dev Pill App URL (https://...)'});
        customUrlRow.set_text(settings.get_string('custom-app-url'));
        customUrlRow.connect('changed', () => settings.set_string('custom-app-url', customUrlRow.get_text().trim()));

        const mailUrlRow = new Adw.EntryRow({title: 'Apps Pill Web Mail URL (optional)'});
        mailUrlRow.set_text(settings.get_string('mail-app-url'));
        mailUrlRow.connect('changed', () => settings.set_string('mail-app-url', mailUrlRow.get_text().trim()));

        appsGroup.add(customNameRow);
        appsGroup.add(customUrlRow);
        appsGroup.add(mailUrlRow);

        const assistantGroup = new Adw.PreferencesGroup({
            title: 'Voice Assistant',
            description: 'Works offline with typed commands. For spoken transcription via Gemini API, save your key to ~/.config/calm-island/gemini_key or export GEMINI_API_KEY.',
        });

        const assistantRow = new Adw.SwitchRow({
            title: 'Show Voice Assistant Pill',
            subtitle: 'Displays the Lavender Voice Orb on the dock (hotkey F4).',
        });
        assistantRow.set_active(settings.get_boolean('assistant-enabled'));
        assistantRow.connect('notify::active', () => settings.set_boolean('assistant-enabled', assistantRow.get_active()));
        assistantGroup.add(assistantRow);

        const keysGroup = new Adw.PreferencesGroup({
            title: 'Keyboard Shortcuts',
            description: 'Configured via GSettings (default: F2 Spotify, F3 Search, F4 Voice Assistant). Existing system shortcuts are never modified.',
        });
        for (const [key, label] of [
            ['open-spotify', 'Open Spotify'],
            ['toggle-search', 'Toggle Search'],
            ['toggle-assistant', 'Toggle Voice Assistant'],
        ]) {
            const row = new Adw.ActionRow({title: label});
            const val = settings.get_strv(key).join(', ') || 'Unbound';
            row.add_suffix(new Gtk.Label({label: val, css_classes: ['dim-label']}));
            keysGroup.add(row);
        }

        page.add(appsGroup);
        page.add(assistantGroup);
        page.add(keysGroup);
        window.add(page);

        // ── Page 2: Bug & Feedback Reporter ────────────────────────────────
        const feedbackPage = new Adw.PreferencesPage({
            title: 'Report & Feedback',
            icon_name: 'mail-send-symbolic',
        });

        const reportGroup = new Adw.PreferencesGroup({
            title: 'Bug & Feedback Reporter',
            description: 'No background telemetry is ever sent. System details are only included if you keep the toggle enabled below.',
        });

        const types = ['Bug Report', 'Feature Request', 'General Feedback'];
        const typeRow = new Adw.ComboRow({
            title: 'Type',
            model: Gtk.StringList.new(types),
        });

        const sysInfoRow = new Adw.SwitchRow({
            title: 'Include basic system info',
            subtitle: `${readOsPrettyName()} · ${getSessionType()} · Calm Island v${this.metadata.version ?? 12}`,
        });
        sysInfoRow.set_active(true);

        const summaryRow = new Adw.EntryRow({title: 'Short summary'});

        const textView = new Gtk.TextView({
            wrap_mode: Gtk.WrapMode.WORD_CHAR,
            top_margin: 10,
            bottom_margin: 10,
            left_margin: 12,
            right_margin: 12,
        });
        const scrolled = new Gtk.ScrolledWindow({
            min_content_height: 120,
            child: textView,
            css_classes: ['card'],
        });

        const statusLabel = new Gtk.Label({
            label: '',
            halign: Gtk.Align.START,
            css_classes: ['dim-label'],
        });

        const buildReportText = () => {
            const kind = types[typeRow.get_selected()] ?? 'Feedback';
            const summary = summaryRow.get_text().trim() || '(no summary)';
            const buf = textView.get_buffer();
            const [start, end] = buf.get_bounds();
            const body = buf.get_text(start, end, false).trim() || '(no details provided)';
            const lines = [
                `## [${kind}] ${summary}`,
                '',
                body,
            ];
            if (sysInfoRow.get_active()) {
                lines.push(
                    '',
                    '---',
                    `- **Extension:** Calm Island — Lavender v${this.metadata.version ?? 12}`,
                    `- **OS:** ${readOsPrettyName()}`,
                    `- **Session:** ${getSessionType()}`,
                    `- **Desktop:** ${GLib.getenv('XDG_CURRENT_DESKTOP') || 'GNOME'}`,
                );
            }
            return {kind, summary, markdown: lines.join('\n')};
        };

        const btnBox = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL,
            spacing: 10,
            margin_top: 10,
        });

        const copyBtn = new Gtk.Button({
            label: 'Copy Report',
            css_classes: ['pill'],
        });
        copyBtn.connect('clicked', () => {
            const {markdown} = buildReportText();
            const display = Gdk.Display.get_default();
            display?.get_clipboard()?.set(markdown);
            statusLabel.set_label('Report copied to clipboard.');
        });

        const submitBtn = new Gtk.Button({
            label: 'Open Report Page',
            css_classes: ['suggested-action', 'pill'],
        });
        submitBtn.connect('clicked', () => {
            const {kind, summary, markdown} = buildReportText();
            const baseUrl = settings.get_string('feedback-url').trim()
                || 'mailto:vaibhavarora@pxlsstudio.in';
            let targetUrl = baseUrl;
            if (baseUrl.startsWith('mailto:')) {
                const sep = baseUrl.includes('?') ? '&' : '?';
                targetUrl = `${baseUrl}${sep}subject=${encodeURIComponent(`[Calm Island ${kind}] ${summary}`)}&body=${encodeURIComponent(markdown)}`;
            } else {
                const sep = baseUrl.includes('?') ? '&' : '?';
                targetUrl = `${baseUrl}${sep}title=${encodeURIComponent(`[${kind}] ${summary}`)}&body=${encodeURIComponent(markdown)}`;
            }
            try {
                Gio.AppInfo.launch_default_for_uri(targetUrl, null);
                statusLabel.set_label('Opened report page in your browser.');
            } catch {
                statusLabel.set_label('Could not open browser — use Copy Report instead.');
            }
        });

        btnBox.append(copyBtn);
        btnBox.append(submitBtn);

        reportGroup.add(typeRow);
        reportGroup.add(sysInfoRow);
        reportGroup.add(summaryRow);

        const detailGroup = new Adw.PreferencesGroup({
            title: 'Details / Steps to Reproduce',
        });
        detailGroup.add(scrolled);
        detailGroup.add(btnBox);
        detailGroup.add(statusLabel);

        const urlGroup = new Adw.PreferencesGroup({
            title: 'Feedback Destination (for packagers)',
        });
        const fbUrlRow = new Adw.EntryRow({title: 'Report URL or mailto:'});
        fbUrlRow.set_text(settings.get_string('feedback-url'));
        fbUrlRow.connect('changed', () => settings.set_string('feedback-url', fbUrlRow.get_text().trim()));
        urlGroup.add(fbUrlRow);

        feedbackPage.add(reportGroup);
        feedbackPage.add(detailGroup);
        feedbackPage.add(urlGroup);
        window.add(feedbackPage);
    }
}
