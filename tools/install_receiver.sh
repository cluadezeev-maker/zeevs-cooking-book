#!/bin/sh
# Installs or updates the recipe receiver (tools/receiver.py) as a background service on
# the home Mac, and tells Tailscale to forward the private-network address to it.
#
#   sh tools/install_receiver.sh             install or update
#   sh tools/install_receiver.sh --remove    stop and remove
#
# The service runs from a copy outside Google Drive: macOS does not let background
# services read the Drive folder. Submissions land in the spool folder next to that copy;
# tools/inbox.py moves them into inputs/inbox/ when the inbox is processed.
set -eu

HERE=$(cd "$(dirname "$0")" && pwd)
APP="$HOME/Library/Application Support/zeevs-cooking-book"
LABEL=com.zeevs-cooking-book.receiver
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/zeevs-cooking-book-receiver.log"
TAILSCALE=/Applications/Tailscale.app/Contents/MacOS/Tailscale
PORT=8787

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true

if [ "${1:-}" = "--remove" ]; then
  "$TAILSCALE" serve --https=443 off 2>/dev/null || true
  rm -f "$PLIST" "$APP/receiver.py"
  echo "Receiver removed. Any submissions still in $APP/spool were left in place."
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

mkdir -p "$APP/spool" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
chmod 700 "$APP" "$APP/spool"
cp "$HERE/receiver.py" "$APP/receiver.py"

cat > "$PLIST" <<EOF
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

launchctl bootstrap "gui/$(id -u)" "$PLIST"
# Needs HTTPS certificates switched on for the Tailscale account (a one-time approval
# by the account owner; the command prints the link if it is still missing).
"$TAILSCALE" serve --bg --https=443 "127.0.0.1:$PORT"
echo "Receiver installed at https://$DNS_NAME/add (private network only). Log: $LOG"
