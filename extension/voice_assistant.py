#!/usr/bin/env python3
"""Standalone Antigravity Voice Assistant helper for Calm Island v12 (Lavender).

Supports:
  --exec "<text>"    Execute a natural-language desktop command directly (JSON output)
  --transcribe FILE  Transcribe a recorded WAV file via Gemini API (pure stdlib)
                     if GEMINI_API_KEY or ~/.config/calm-island/gemini_key is set.
  --speak "<text>"   Speak a short confirmation via spd-say when available.
"""
import argparse
import base64
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

KEY_FILE = Path.home() / ".config" / "calm-island" / "gemini_key"


def get_gemini_key() -> str:
    env_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if env_key:
        return env_key
    if KEY_FILE.exists():
        return KEY_FILE.read_text(encoding="utf-8").strip()
    return ""


def speak(text: str) -> None:
    if shutil.which("spd-say"):
        subprocess.Popen(
            ["spd-say", "-r", "8", text],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )


def transcribe_wav(wav_path: Path) -> dict:
    if not wav_path.exists() or wav_path.stat().st_size < 1000:
        return {"ok": False, "error": "Recording was empty or too short."}
    api_key = get_gemini_key()
    if not api_key:
        return {
            "ok": False,
            "error": "No GEMINI_API_KEY found. Save your key to ~/.config/calm-island/gemini_key to enable voice transcription, or type commands directly.",
        }
    audio_b64 = base64.b64encode(wav_path.read_bytes()).decode("ascii")
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"gemini-2.0-flash:generateContent?key={api_key}"
    )
    payload = {
        "contents": [
            {
                "parts": [
                    {
                        "text": "Transcribe the spoken command verbatim. Return ONLY the plain spoken words, no quotes or commentary."
                    },
                    {
                        "inline_data": {
                            "mime_type": "audio/wav",
                            "data": audio_b64,
                        }
                    },
                ]
            }
        ]
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        text = (
            data["candidates"][0]["content"]["parts"][0]["text"]
            .strip()
        )
        return {"ok": True, "text": text}
    except (urllib.error.URLError, KeyError, IndexError, ValueError) as exc:
        return {"ok": False, "error": f"Transcription failed: {exc}"}


def parse_command(raw_text: str) -> dict:
    q = raw_text.strip().lower()
    if not q:
        return {"action": "noop", "reply": "Say or type a command."}
    if "spotify" in q or "play music" in q or "open music" in q:
        return {"action": "spotify", "reply": "Opening Spotify."}
    if "pxls" in q:
        return {"action": "pxls", "reply": "Opening PXLS Admin."}
    if "titan" in q or "email" in q or "mail" in q:
        return {"action": "titan", "reply": "Opening Titan Mail."}
    if "terminal" in q or "shell" in q:
        return {"action": "terminal", "reply": "Opening Terminal."}
    if "search" in q or "spotlight" in q:
        return {"action": "search", "reply": "Opening Search."}
    if "lock" in q:
        return {"action": "lock", "reply": "Locking screen."}
    if "unmute" in q:
        return {"action": "unmute", "reply": "Unmuted."}
    if "mute" in q:
        return {"action": "mute", "reply": "Toggled mute."}
    m = re.search(r"volume\s+(?:to\s+)?(\d{1,3})", q)
    if m:
        pct = max(0, min(100, int(m.group(1))))
        return {"action": "volume", "value": pct, "reply": f"Volume set to {pct}%."}
    m = re.search(r"brightness\s+(?:to\s+)?(\d{1,3})", q)
    if m:
        pct = max(5, min(100, int(m.group(1))))
        return {"action": "brightness", "value": pct, "reply": f"Brightness set to {pct}%."}
    if "wifi off" in q or "wi-fi off" in q:
        return {"action": "wifi_off", "reply": "Turning Wi-Fi off."}
    if "wifi on" in q or "wi-fi on" in q:
        return {"action": "wifi_on", "reply": "Turning Wi-Fi on."}
    if "quiet" in q:
        return {"action": "profile", "value": "quiet", "reply": "Switched to Quiet mode."}
    if "balanced" in q:
        return {"action": "profile", "value": "balanced", "reply": "Switched to Balanced mode."}
    if "performance" in q:
        return {"action": "profile", "value": "performance", "reply": "Switched to Performance mode."}
    if "night light" in q:
        return {"action": "night_light", "reply": "Toggled Night Light."}
    if "do not disturb" in q or "dnd" in q:
        return {"action": "dnd", "reply": "Toggled Do Not Disturb."}
    if "caffeine" in q or "keep awake" in q:
        return {"action": "caffeine", "reply": "Toggled Keep Awake."}
    return {"action": "antigravity", "query": raw_text.strip(), "reply": "Opening Antigravity."}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--exec", dest="exec_text", help="Parse natural-language command")
    parser.add_argument("--transcribe", dest="wav_file", help="Transcribe WAV file")
    parser.add_argument("--speak", dest="speak_text", help="Speak text via spd-say")
    args = parser.parse_args()

    if args.speak_text:
        speak(args.speak_text)
        print(json.dumps({"ok": True}))
        return 0
    if args.wav_file:
        print(json.dumps(transcribe_wav(Path(args.wav_file))))
        return 0
    if args.exec_text is not None:
        print(json.dumps(parse_command(args.exec_text)))
        return 0
    print(json.dumps({"ok": False, "error": "No action specified"}))
    return 1


if __name__ == "__main__":
    sys.exit(main())
