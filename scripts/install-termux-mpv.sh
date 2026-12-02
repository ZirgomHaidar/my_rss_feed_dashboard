#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail

# Installs ~/bin/termux-url-opener on Android Termux so sharing any YouTube link
# to Termux resolves the stream via yt-dlp and opens it in mpv-android (is.xyz.mpv).

pkg update -y
pkg install -y python
pip install -U yt-dlp

mkdir -p "$HOME/bin"

cat > "$HOME/bin/termux-url-opener" <<'SH'
#!/data/data/com.termux/files/usr/bin/bash
set -u

URL="${1:-}"
if [ -z "$URL" ]; then
  exit 1
fi

echo "Resolving stream via yt-dlp..."
STREAM_URL="$(yt-dlp -f "best[height<=1080][ext=mp4]/best[height<=1080]/best" --no-playlist -g "$URL" 2>/dev/null | head -n 1)"

TARGET="${STREAM_URL:-$URL}"
echo "Launching mpv-android..."

am start -a android.intent.action.VIEW -d "$TARGET" -n is.xyz.mpv/.MPVActivity >/dev/null 2>&1 \
  || am start -a android.intent.action.VIEW -d "$TARGET" -p is.xyz.mpv >/dev/null 2>&1 \
  || echo "Could not launch mpv-android (is.xyz.mpv). Make sure mpv-android is installed."
SH

chmod +x "$HOME/bin/termux-url-opener"
echo "Installed $HOME/bin/termux-url-opener"
