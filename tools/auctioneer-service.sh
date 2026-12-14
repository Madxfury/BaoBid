#!/bin/bash
# The BaoBid auctioneer as a background service on the auctioneer's Mac (launchd),
# so nobody has to open a terminal before an auction: it starts at login, restarts
# if it ever stops, finds the gateway whenever it is plugged in, and keeps the
# website's dashboard (/admin) and live screen (/live) connected.
#
#   tools/auctioneer-service.sh install     once (and again after changing the tools)
#   tools/auctioneer-service.sh status      running? gateway seen? the last log lines
#   tools/auctioneer-service.sh logs        follow the log (Ctrl-C to leave)
#   tools/auctioneer-service.sh stop        free the gateway's USB port (for demo, claim, selftest)
#   tools/auctioneer-service.sh start       start it again (it also starts at the next login)
#   tools/auctioneer-service.sh restart
#   tools/auctioneer-service.sh run         stop the service and run the console here, to type commands
#   tools/auctioneer-service.sh uninstall   stop it for good and remove it
#
# install copies the tools and the contract to ~/.baobid/service with their own
# Python environment: macOS does not let background services read Desktop,
# Documents or Downloads, where this repository may live. The operator key stays
# where it is, in ~/.baobid/deployer.json. Log: ~/.baobid/auctioneer.log.
#
# BAOBID_SITE (default https://baobid.vercel.app), BAOBID_RPC and BAOBID_PYTHON
# (default python3) are read at install.
set -euo pipefail

LABEL="app.baobid.auctioneer"
SITE="${BAOBID_SITE:-https://baobid.vercel.app}"
PY="${BAOBID_PYTHON:-python3}"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA="$HOME/.baobid"
APP="$DATA/service"
LOG="$DATA/auctioneer.log"
KEY="$DATA/deployer.json"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)"

say() { printf '%s\n' "$*"; }
die() { printf 'auctioneer-service: %s\n' "$*" >&2; exit 1; }
xml() { sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' <<<"$1"; }
mac_only() { [ "$(uname -s)" = Darwin ] || die "this runs the console under launchd, on macOS only (elsewhere: tools/auctioneer.py --site $SITE)"; }
loaded() { launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; }

plist() {
    local env=""
    [ -n "${BAOBID_RPC:-}" ] && env="<key>BAOBID_RPC</key><string>$(xml "$BAOBID_RPC")</string>"
    cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml "$APP/.venv/bin/python")</string>
    <string>-u</string>
    <string>$(xml "$APP/tools/auctioneer.py")</string>
    <string>console</string>
    <string>--service</string>
    <string>--site</string>
    <string>$(xml "$SITE")</string>
  </array>
  <key>WorkingDirectory</key><string>$(xml "$APP/tools")</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PYTHONUNBUFFERED</key><string>1</string>
    <key>PATH</key><string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string>
    $env
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$(xml "$LOG")</string>
  <key>StandardErrorPath</key><string>$(xml "$LOG")</string>
</dict>
</plist>
EOF
}

rotate_log() {
    if [ -f "$LOG" ] && [ "$(wc -c <"$LOG")" -gt 5000000 ]; then mv -f "$LOG" "$LOG.old"; fi
}

start() {
    [ -f "$PLIST" ] || die "not installed yet: run  tools/auctioneer-service.sh install"
    if loaded; then say "Already running."; return; fi
    rotate_log
    launchctl bootstrap "$DOMAIN" "$PLIST"
    say "Started. The dashboard shows the laptop online within a few seconds: $SITE/admin"
}

stop() {
    if loaded; then
        launchctl bootout "$DOMAIN/$LABEL"
        say "Stopped. The gateway's USB port is free. It starts again at the next login, or with: tools/auctioneer-service.sh start"
    else
        say "Not running."
    fi
}

install() {
    mac_only
    [ -f "$KEY" ] || die "no operator key at $KEY. The live site only accepts the laptop that signs with the contract's operator key: put the deployer key file there first."
    "$PY" -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null || die "$PY must be Python 3.10 or newer (set BAOBID_PYTHON)"

    say "Copying the tools and the contract to $APP ..."
    mkdir -p "$APP/tools" "$APP/contracts"
    cp "$REPO"/tools/*.py "$REPO/tools/requirements.txt" "$APP/tools/"
    cp "$REPO/contracts/BaoBidAuction.sol" "$APP/contracts/"

    local want have=""
    want="$({ cat "$APP/tools/requirements.txt"; "$PY" -c 'import sys; print(sys.executable, sys.version)'; } | shasum | cut -c1-16)"
    [ -f "$APP/.venv/.baobid-reqs" ] && have="$(cat "$APP/.venv/.baobid-reqs")"
    if [ ! -x "$APP/.venv/bin/python" ] || [ "$want" != "$have" ]; then
        say "Setting up its Python environment (a minute, once) ..."
        rm -rf "$APP/.venv"
        "$PY" -m venv "$APP/.venv"
        "$APP/.venv/bin/pip" install -q --upgrade pip
        "$APP/.venv/bin/pip" install -q -r "$APP/tools/requirements.txt"
        echo "$want" >"$APP/.venv/.baobid-reqs"
    fi
    "$APP/.venv/bin/python" -c 'import serial, web3, eth_account, solcx' || die "the Python environment in $APP/.venv is incomplete"

    mkdir -p "$(dirname "$PLIST")"
    plist >"$PLIST"
    plutil -lint "$PLIST" >/dev/null || die "bad service file $PLIST"
    if loaded; then launchctl bootout "$DOMAIN/$LABEL" || true; sleep 1; fi
    start
    say "Installed: it now starts at every login and restarts if it stops."
    say "Check it any time with: tools/auctioneer-service.sh status"
}

status() {
    if loaded; then
        local pid
        pid="$(launchctl print "$DOMAIN/$LABEL" 2>/dev/null | awk '/^\tpid = /{print $3}')"
        say "Running${pid:+ (pid $pid)} for $SITE"
    elif [ -f "$PLIST" ]; then
        say "Installed, not running (start it with: tools/auctioneer-service.sh start)"
    else
        say "Not installed (tools/auctioneer-service.sh install)"
    fi
    if [ -f "$LOG" ]; then say ""; say "Last lines of $LOG:"; tail -n 15 "$LOG"; fi
}

case "${1:-}" in
    install|update) install ;;
    start) mac_only; start ;;
    stop) mac_only; stop ;;
    restart) mac_only; if loaded; then launchctl kickstart -k "$DOMAIN/$LABEL"; say "Restarted."; else start; fi ;;
    status) mac_only; status ;;
    logs) touch "$LOG"; tail -n 50 -f "$LOG" ;;
    run)
        mac_only
        if loaded; then launchctl bootout "$DOMAIN/$LABEL"; say "(service stopped while you use the console; start it again afterwards)"; fi
        [ -x "$APP/.venv/bin/python" ] || die "not installed yet: run  tools/auctioneer-service.sh install"
        exec "$APP/.venv/bin/python" "$REPO/tools/auctioneer.py" console --site "$SITE"
        ;;
    uninstall)
        mac_only
        if loaded; then launchctl bootout "$DOMAIN/$LABEL" || true; fi
        rm -f "$PLIST"
        rm -rf "$APP"
        say "Removed. Your operator key, claims log and auctioneer log in $DATA are untouched."
        ;;
    plist) plist ;;   # print the service file (for checking it)
    *) sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
