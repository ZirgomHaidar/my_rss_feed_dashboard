#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail

# Sets up Termux + mpv-android integration for The Wire:
# 1. ~/bin/termux-mpv-resolve : extracts playable stream via yt-dlp and opens mpv-android
# 2. ~/bin/termux-mpv-bridge  : local HTTP server (127.0.0.1:8765) for 1-tap PWA playback
# 3. ~/bin/termux-url-opener  : backup Share -> Termux handler

pkg update -y
pkg install -y python
pip install -U yt-dlp

mkdir -p "$HOME/bin" "$HOME/.shortcuts"

cat > "$HOME/bin/termux-mpv-resolve" <<'SH'
#!/data/data/com.termux/files/usr/bin/bash
set -u

URL="${1:-}"
if [ -z "$URL" ]; then
  echo "Usage: termux-mpv-resolve <youtube-url>" >&2
  exit 1
fi

STREAM_URL="$(yt-dlp --extractor-args "youtube:player_client=android" -f "b[vcodec!=none][acodec!=none]/b" --no-playlist -g "$URL" 2>/dev/null | head -n 1)"

if [ -z "$STREAM_URL" ]; then
  STREAM_URL="$(yt-dlp -f "b[vcodec!=none][acodec!=none]/b" --no-playlist -g "$URL" 2>/dev/null | head -n 1)"
fi

if [ -z "$STREAM_URL" ]; then
  echo "yt-dlp failed to extract a playable stream URL." >&2
  exit 2
fi

am start -a android.intent.action.VIEW -d "$STREAM_URL" -t "video/mp4" -n is.xyz.mpv/.MPVActivity >/dev/null 2>&1 \
  || am start -a android.intent.action.VIEW -d "$STREAM_URL" -t "video/*" -p is.xyz.mpv >/dev/null 2>&1 \
  || {
    echo "Could not launch mpv-android (is.xyz.mpv). Make sure mpv-android is installed." >&2
    exit 3
  }
SH
chmod +x "$HOME/bin/termux-mpv-resolve"

cat > "$HOME/bin/termux-mpv-bridge" <<'PY'
#!/data/data/com.termux/files/usr/bin/env python3
"""Local HTTP bridge (127.0.0.1:8765) allowing The Wire PWA to launch mpv-android."""

import http.server
import json
import os
import subprocess
import urllib.parse

HOST = "127.0.0.1"
PORT = 8765
RESOLVER = os.path.expanduser("~/bin/termux-mpv-resolve")


class BridgeHandler(http.server.BaseHTTPRequestHandler):
    def _send_cors_headers(self) -> None:
        origin = self.headers.get("Origin") or "*"
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def _send_json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/health":
            self._send_json(200, {"ok": True})
            return

        if parsed.path != "/play":
            self._send_json(404, {"error": "Not found"})
            return

        qs = urllib.parse.parse_qs(parsed.query)
        target = (qs.get("url") or [""])[0].strip()
        target_parsed = urllib.parse.urlparse(target)
        if target_parsed.scheme not in ("http", "https") or not target_parsed.netloc:
            self._send_json(400, {"error": "Invalid URL"})
            return

        proc = subprocess.run([RESOLVER, target], capture_output=True, text=True, timeout=30)
        if proc.returncode != 0:
            msg = (proc.stderr or proc.stdout or "Failed to launch mpv-android").strip()
            self._send_json(502, {"error": msg})
            return

        self._send_json(200, {"ok": True})

    def log_message(self, fmt: str, *args) -> None:
        return


if __name__ == "__main__":
    server = http.server.ThreadingHTTPServer((HOST, PORT), BridgeHandler)
    print(f"Termux MPV bridge listening on http://{HOST}:{PORT}")
    server.serve_forever()
PY
chmod +x "$HOME/bin/termux-mpv-bridge"

cat > "$HOME/bin/termux-url-opener" <<'SH'
#!/data/data/com.termux/files/usr/bin/bash
exec "$HOME/bin/termux-mpv-resolve" "${1:-}"
SH
chmod +x "$HOME/bin/termux-url-opener"

cat > "$HOME/.shortcuts/Start MPV Bridge" <<'SH'
#!/data/data/com.termux/files/usr/bin/bash
pkill -f termux-mpv-bridge 2>/dev/null || true
termux-wake-lock 2>/dev/null || true
nohup "$HOME/bin/termux-mpv-bridge" > "$HOME/.mpv-bridge.log" 2>&1 &
echo "MPV bridge started on 127.0.0.1:8765"
SH
chmod +x "$HOME/.shortcuts/Start MPV Bridge"

echo ""
echo "Installed Termux MPV tools:"
echo "  - $HOME/bin/termux-mpv-bridge (1-tap PWA bridge)"
echo "  - $HOME/bin/termux-url-opener (Share -> Termux backup)"
echo ""
echo "Start the bridge in Termux now with:"
echo "  termux-wake-lock && nohup ~/bin/termux-mpv-bridge > ~/.mpv-bridge.log 2>&1 &"
