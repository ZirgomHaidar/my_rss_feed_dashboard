#!/usr/bin/env bash
set -euo pipefail

BIN_DIR="$HOME/.local/bin"
APP_DIR="$HOME/.local/share/applications"
HANDLER="$BIN_DIR/mpv-url-handler"
DESKTOP="$APP_DIR/mpv-url-handler.desktop"

mkdir -p "$BIN_DIR" "$APP_DIR"

cat > "$HANDLER" <<'PY'
#!/usr/bin/env python3
"""Launch mpv safely from mpv://open?url=... or mpv://https://... links."""

import os
import subprocess
import sys
from urllib.parse import parse_qs, urlparse

# Prefer YouTube HLS (m3u8) streams capped at 1080p (preferring 60fps) to avoid HTTP 403 on raw DASH URLs.
YTDL_FORMAT = (
    "bestvideo[height<=?1080][protocol^=m3u8]+bestaudio[protocol^=m3u8]/"
    "best[height<=?1080][vcodec!=none][acodec!=none]/best[vcodec!=none][acodec!=none]/best"
)


def extract_target(raw: str) -> str | None:
    raw = raw.strip()
    if not raw:
        return None

    parsed = urlparse(raw)
    if parsed.scheme == "mpv":
        qs = parse_qs(parsed.query)
        if "url" in qs and qs["url"]:
            target = qs["url"][0].strip()
        else:
            rest = raw[len("mpv://") :]
            if rest.startswith("https//"):
                target = "https://" + rest[len("https//") :]
            elif rest.startswith("http//"):
                target = "http://" + rest[len("http//") :]
            else:
                target = rest
    else:
        target = raw

    t = urlparse(target)
    if t.scheme in ("http", "https") and t.netloc:
        return target
    return None


def launch_and_watch(target: str) -> None:
    base_cmd = [
        "mpv",
        "--force-window=immediate",
        f"--ytdl-format={YTDL_FORMAT}",
    ]
    res = subprocess.run(
        [*base_cmd, "--", target],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    if res.returncode == 2:
        subprocess.run(
            [
                "mpv",
                "--force-window=immediate",
                "--ytdl-raw-options=extractor-args=youtube:player_client=android",
                "--",
                target,
            ],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )


def main() -> int:
    if len(sys.argv) < 2:
        return 1
    target = extract_target(sys.argv[1])
    if not target:
        return 1

    # Detach so the browser returns immediately while keeping automatic fallback on exit code 2.
    pid = os.fork()
    if pid > 0:
        return 0
    os.setsid()
    launch_and_watch(target)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
PY

chmod +x "$HANDLER"

cat > "$DESKTOP" <<EOF
[Desktop Entry]
Name=MPV URL Handler
Comment=Open mpv:// links in MPV media player
Exec=$HANDLER %u
Terminal=false
Type=Application
MimeType=x-scheme-handler/mpv;
NoDisplay=true
EOF

xdg-mime default mpv-url-handler.desktop x-scheme-handler/mpv
update-desktop-database "$APP_DIR" 2>/dev/null || true

echo "Installed: $HANDLER"
echo "Registered: $(xdg-mime query default x-scheme-handler/mpv)"
