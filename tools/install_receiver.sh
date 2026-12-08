#!/bin/sh
# Installs or updates the two background services on the home Mac and tells Tailscale to
# forward this Mac's private-network address to them:
#
#   receiver.py        recipe submissions, owner only         https://<mac>/add       (port 443)
#   notes_receiver.py  short notes left on recipe pages       https://<mac>:8443/note
#
#   sh tools/install_receiver.sh             install or update
#   sh tools/install_receiver.sh --remove    stop and remove
#
# This script only ever sets up private forwarding (Tailscale Serve). Whether the notes
# port is also open to the internet (Tailscale Funnel) is a separate, deliberate step that
# Zeev takes himself (see CLAUDE.md); the script leaves that setting alone.
#
# The services run from copies outside Google Drive: macOS does not let background
# services read the Drive folder. Submissions land in spool folders next to those copies;
# tools/inbox.py moves them into inputs/inbox/ when the inbox is processed.
set -eu

HERE=$(cd "$(dirname "$0")" && pwd)
APP="$HOME/Library/Application Support/zeevs-cooking-book"
NOTES="$APP/notes"
AGENTS="$HOME/Library/LaunchAgents"
LABEL=com.zeevs-cooking-book.receiver
NOTES_LABEL=com.zeevs-cooking-book.notes
LOG="$HOME/Library/Logs/zeevs-cooking-book-receiver.log"
NOTES_LOG="$HOME/Library/Logs/zeevs-cooking-book-notes.log"
TAILSCALE=/Applications/Tailscale.app/Contents/MacOS/Tailscale
PORT=8787
NOTES_PORT=8788

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootout "gui/$(id -u)/$NOTES_LABEL" 2>/dev/null || true

if [ "${1:-}" = "--remove" ]; then
  "$TAILSCALE" serve --https=443 off 2>/dev/null || true
  "$TAILSCALE" serve --https=8443 off 2>/dev/null || true
  rm -f "$AGENTS/$LABEL.plist" "$AGENTS/$NOTES_LABEL.plist" "$APP/receiver.py" "$NOTES/notes_receiver.py" "$NOTES/notes.sb"
  echo "Receivers removed. Anything still in $APP/spool or $NOTES/spool was left in place."
  exit 0
fi

# This Mac's private-network name and the login that owns its Tailscale account.
IDENTITY=$("$TAILSCALE" status --json | /usr/bin/python3 -c '
import json, sys
status = json.load(sys.stdin)
me = status["Self"]
print(me["DNSName"].rstrip("."), status["User"][str(me["UserID"])]["LoginName"])')
DNS_NAME=${IDENTITY% *}
OWNER=${IDENTITY#* }
# The real Python program. /usr/bin/python3 is a launcher that starts it as a second
# process, which the notes sandbox forbids.
PYTHON=$(/usr/bin/python3 -c 'import os, sys; print(os.path.join(sys.base_prefix, "Resources/Python.app/Contents/MacOS/Python"))')

mkdir -p "$APP/spool" "$NOTES/spool" "$AGENTS" "$HOME/Library/Logs"
chmod 700 "$APP" "$APP/spool" "$NOTES" "$NOTES/spool"
cp "$HERE/receiver.py" "$APP/receiver.py"
cp "$HERE/notes_receiver.py" "$NOTES/notes_receiver.py"

# ---- recipe receiver (owner only) ----
cat > "$AGENTS/$LABEL.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/python3</string>
    <string>$APP/receiver.py</string>
    <string>$APP/spool</string>
    <string>$DNS_NAME</string>
    <string>$OWNER</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
EOF

# ---- notes receiver, inside a sandbox ----
# It may read only system files and its own folder, write only to its spool, listen only
# on its local port, and may not start programs or open outgoing connections.
cat > "$NOTES/notes.sb" <<EOF
(version 1)
(allow default)
(deny file-read* (subpath "/Users") (subpath "/Volumes") (subpath "/private/var/root"))
(allow file-read* (subpath "$NOTES"))
(deny file-write*)
(allow file-write* (subpath "$NOTES/spool") (literal "/dev/null"))
(deny process-fork)
(deny process-exec)
(allow process-exec (literal "$PYTHON"))
(deny network-outbound)
(deny network-inbound)
(allow network-inbound (local tcp "localhost:$NOTES_PORT"))
(allow network-bind (local tcp "localhost:$NOTES_PORT"))
EOF

cat > "$AGENTS/$NOTES_LABEL.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$NOTES_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/sandbox-exec</string>
    <string>-f</string>
    <string>$NOTES/notes.sb</string>
    <string>$PYTHON</string>
    <string>$NOTES/notes_receiver.py</string>
    <string>$NOTES/spool</string>
    <string>$DNS_NAME</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$NOTES_LOG</string>
  <key>StandardErrorPath</key><string>$NOTES_LOG</string>
</dict>
</plist>
EOF

launchctl bootstrap "gui/$(id -u)" "$AGENTS/$LABEL.plist"
launchctl bootstrap "gui/$(id -u)" "$AGENTS/$NOTES_LABEL.plist"
# Needs HTTPS certificates switched on for the Tailscale account (a one-time approval
# by the account owner; the command prints the link if it is still missing).
"$TAILSCALE" serve --bg --https=443 "127.0.0.1:$PORT"
# The notes port is left exactly as it is when already forwarded, so an update never
# changes whether it is private or public. That choice is Zeev's.
if "$TAILSCALE" serve status 2>/dev/null | grep -q ":8443"; then
  echo "Notes port 8443 is already forwarded; its private or public setting was not touched."
else
  "$TAILSCALE" serve --bg --https=8443 "127.0.0.1:$NOTES_PORT"
  echo "Notes port 8443 forwarded on the private network only."
fi
echo "Receivers installed for $DNS_NAME."
echo "Logs: $LOG and $NOTES_LOG"
