#!/usr/bin/env python3
"""BaoBid auctioneer console: runs auctions on the gateway over its USB port.

Needs pyserial. Opening the port restarts the gateway, so start this
before the auction and keep it running.

  python3 auctioneer.py                  console: type commands, see bids live
  python3 auctioneer.py selftest         checks the gateway and both TAGs, no presses
  python3 auctioneer.py demo             one lot; press BID on TAG 1 and TAG 2
  python3 auctioneer.py demo --seconds 90 --price 500 --step 50 --title "Brass lamp"
  python3 auctioneer.py claim --tag 1 --name Sanskar --limit 0.01   ask TAG 1 to be claimed
  python3 auctioneer.py claim --tag 1 --release                      ask TAG 1 to be freed
  python3 auctioneer.py --site https://baobid.vercel.app              console that also passes on
                                         claims made on the website (tap-to-claim), opens the lots
                                         started from the admin dashboard (and settles them on
                                         Sepolia when sold), and feeds the website's live screen;
                                         it signs in to the site with the operator key in
                                         ~/.baobid/deployer.json

demo also settles a SOLD lot on Sepolia (add --no-pay to skip): the winning
signed bid is posted to BaoBidAuction, the winner's TAG asks for a BID press
and pays from its own wallet; if it does not pay in time, the runner-up is
offered the lot at its own last bid. Add --walk-away to rehearse that: the
winner is never asked to pay, so the lot always goes to the runner-up.
Run it with tools/.venv/bin/python.

Console commands (sent to the gateway as typed):
  open <price> <step> <seconds> <title>   open the next lot, e.g. open 1000 100 60 Vintage camera
  close                                    hammer now (sold to the leader)
  cancel                                   call the lot off
  idle                                     clear the result from the screens
  time <seconds>                           set the time left on the open lot
  claim <tag> <name> <limit ETH>           e.g. claim 1 Sanskar 0.01 (the TAG asks for a BID press)
  release <tag>                            free a claimed TAG (BID press on the TAG)
  status, beep, help
  quit

Add -v to see every line, TAG heartbeats included. The gateway's USB lines
are described in gateway/README.md.
"""

import argparse
import http.client
import json
import os
import queue
import re
import sys
import threading
import time
import urllib.error
import urllib.parse

import serial


def find_gateway_port():
    """The gateway's USB port: its CH340 USB-serial chip (VID 1a86), never a TAG's XIAO (usbmodem)."""
    from serial.tools import list_ports
    ports = list(list_ports.comports())
    for p in ports:
        if p.vid == 0x1A86:
            return p.device
    for p in ports:
        if re.search(r"/cu\.(usbserial|wchusbserial)", p.device):
            return p.device
    return None


class Gateway:
    """The gateway over USB. With port "auto" it is found by itself, and when its
    cable is pulled the console keeps running and picks it up again when it is
    plugged back in (on any USB socket)."""

    def __init__(self, port="auto", verbose=False):
        self.want = port
        self.ser = None
        self.next_try = 0
        self.waiting_said = False
        self.t0 = time.time()
        self.buf = b""
        self.lines = []
        self.verbose = verbose
        self.show_status_until = 0
        self._connect()

    def _connect(self):
        self.next_try = time.time() + 1
        port = find_gateway_port() if self.want == "auto" else self.want
        if not port or (self.want == "auto" and not os.path.exists(port)):
            if not self.waiting_said:
                print(f"{time.strftime('%H:%M:%S')}  Waiting for the gateway on USB (plug it in) ...")
                self.waiting_said = True
            return False
        try:
            ser = serial.Serial()
            ser.port = port
            ser.baudrate = 115200
            ser.timeout = 0.01
            ser.dtr = False
            ser.rts = False
            ser.open()
        except (serial.SerialException, OSError) as e:
            if not self.waiting_said:
                print(f"{time.strftime('%H:%M:%S')}  Gateway port {port} busy or not ready ({e}); trying again ...")
                self.waiting_said = True
            return False
        self.ser, self.buf, self.waiting_said = ser, b"", False
        print(f"{time.strftime('%H:%M:%S')}  Gateway found on {port}")
        return True

    def _lost(self, e):
        try:
            self.ser.close()
        except Exception:
            pass
        self.ser = None
        self.lines.append((time.time(), "GW GONE"))
        if LIVE:
            LIVE.add("GW GONE")
        print(f"{time.strftime('%H:%M:%S')}  Gateway unplugged ({e.__class__.__name__}). Waiting for it on USB ...")
        self.waiting_said = True

    @property
    def connected(self):
        return self.ser is not None

    def stamp(self):
        return f"{time.time() - self.t0:8.3f}"

    def send(self, line, show=True):
        if not self.ser:
            if show:
                print(f"not sent, the gateway is not plugged in: {line}")
            return
        try:
            self.ser.write((line + "\n").encode())
        except (serial.SerialException, OSError) as e:
            self._lost(e)
            return
        if line.strip() == "status":
            self.show_status_until = time.time() + 1.5
        if show and self.verbose:
            print(f"{self.stamp()}  laptop -> gateway  {line}")

    def poll(self):
        if not self.ser:
            if time.time() >= self.next_try:
                self._connect()
            time.sleep(0.01)
            return []
        try:
            self.buf += self.ser.read(4096)
        except (serial.SerialException, OSError) as e:
            self._lost(e)
            return []
        new = []
        while b"\n" in self.buf:
            raw, self.buf = self.buf.split(b"\n", 1)
            text = raw.decode(errors="replace").strip()
            if not text:
                continue
            self.lines.append((time.time(), text))
            new.append(text)
            if LIVE and text.startswith("GW ") and not text.startswith("GW HELP "):
                LIVE.add(text)
            if self.verbose:
                if not re.match(r"^\d< HB ", text) or self.verbose > 1:
                    print(f"{self.stamp()}  {text}")
            else:
                nice = describe(text, time.time() < self.show_status_until)
                if nice:
                    print(f"{time.strftime('%H:%M:%S')}  {nice}")
        return new

    def wait_for(self, pattern, timeout=4.0):
        end = time.time() + timeout
        rx = re.compile(pattern)
        while time.time() < end:
            for text in self.poll():
                m = rx.search(text)
                if m:
                    return m
        return None

    def tag_state(self, tag):
        """The TAG's latest link state from the gateway: searching, linking, linked, ready, off, or None."""
        for _, text in reversed(self.lines):
            if text == "GW GONE":       # unplugged since: nothing is known
                return None
            m = re.match(rf"^GW TAG {tag} (\w+)$", text)
            if m:
                return m.group(1)
        return None

    def wait_ready(self, timeout=30):
        """Wait until both TAGs are ready; returns the set of ready TAG numbers."""
        ready = set()
        for _, text in self.lines:
            m = re.match(r"^GW TAG (\d) (\w+)$", text)
            if m:
                (ready.add if m.group(2) == "ready" else ready.discard)(int(m.group(1)))
        end = time.time() + timeout
        while time.time() < end and len(ready) < 2:
            for text in self.poll():
                m = re.match(r"^GW TAG (\d) (\w+)$", text)
                if m:
                    (ready.add if m.group(2) == "ready" else ready.discard)(int(m.group(1)))
        return ready


def describe(text, show_status=False):
    """A line for the auctioneer, or None to keep it quiet."""
    m = re.match(r"^GW READY baobid-gateway (\S+)", text)
    if m:
        return f"Gateway started (firmware {m.group(1)}). Waiting for the TAGs ..."
    m = re.match(r"^GW TAG (\d) (searching|linking|linked|ready|off)$", text)
    if m:
        words = {"searching": "searching over Bluetooth", "linking": "connecting", "linked": "connected",
                 "ready": "READY", "off": "switched OFF"}
        return f"TAG {m.group(1)}: {words[m.group(2)]}"
    m = re.match(r"^GW LOT (\d+) open price=(\d+) step=(\d+) secs=(\d+) title=(.*)$", text)
    if m:
        lot, price, step, secs, title = m.groups()
        return f"Lot {lot} OPEN: {title}. Starts at {price}, step {step}, {int(secs) // 60}:{int(secs) % 60:02d}"
    m = re.match(r"^GW BID (\d+) (\d) (\d+) (ACK|NAK)(?: (\w+))?(?: (\d+))?$", text)
    if m:
        lot, tag, amount, verdict, why, price = m.groups()
        if verdict == "ACK":
            return f"TAG {tag} bids {amount}: accepted, TAG {tag} leads" + (" (repeat)" if why == "repeat" else "")
        if why == "stale":
            return f"TAG {tag} bid {amount}: too late, the price is already {price}"
        if why == "leading":
            return f"TAG {tag} bid {amount} while leading: refused"
        if why == "wallet":
            return f"TAG {tag} bid {amount}: refused, its wallet can pay at most {price} ({int(price) / 1e6:.4f} ETH)"
        return f"TAG {tag} bid {amount}: refused, lot {lot} is closed"
    m = re.match(r"^GW CAP (\d) (\d+|off)$", text)
    if m:
        if m.group(2) == "off":
            return f"TAG {m.group(1)}: wallet limit off"
        return f"TAG {m.group(1)}: wallet covers bids up to {m.group(2)} ({int(m.group(2)) / 1e6:.4f} ETH)"
    m = re.match(r"^GW LEFT (\d+) (\d+)$", text)
    if m:
        s = int(m.group(2))
        return f"    {s // 60}:{s % 60:02d} left"
    m = re.match(r"^GW CLOSE (\d+) SOLD (\d) (\d+)$", text)
    if m:
        return f"*** Lot {m.group(1)} SOLD to TAG {m.group(2)} for {m.group(3)} ***"
    m = re.match(r"^GW CLOSE (\d+) UNSOLD (\d+)$", text)
    if m:
        return f"Lot {m.group(1)} closed UNSOLD (no bids)"
    m = re.match(r"^GW (CANCEL|IDLE) (\d+)$", text)
    if m:
        return f"Lot {m.group(2)} called off" if m.group(1) == "CANCEL" else "Screens cleared, waiting for the next lot"
    m = re.match(r"^GW LINK (\d) down$", text)
    if m:
        return f"TAG {m.group(1)}: Bluetooth link lost, reconnecting ..."
    m = re.match(r"^GW RESYNC (\d)", text)
    if m:
        return f"TAG {m.group(1)}: screen was out of step, sent it the lot again"
    m = re.match(r"^GW OLED (on|off)$", text)
    if m:
        return f"Gateway slide switch {m.group(1).upper()} (screen and speaker)"
    if text.startswith("GW ERR ") or text.startswith("GW WRONG ") or text.startswith("GW HELP ") or text.startswith("GW NOTE "):
        return text[3:]
    if show_status and (text.startswith("GW TAG ") or text.startswith("GW LOT ") or text.startswith("GW STATUS ")):
        return text[3:]
    return None


# ---------------------------------------------------------------- console

def console(gw, relay=None, pay=True, service=False):
    if service:
        # Under launchd (tools/auctioneer-service.sh) there is no terminal: nothing is typed,
        # and the input closes at once. Keep running; the website's dashboard drives the lots.
        print(f"{time.strftime('%Y-%m-%d %H:%M:%S')}  BaoBid auctioneer running as a background service"
              + (f" for {relay.site}" if relay else " (no --site: nothing to take lots from)"))
        if relay and not relay.acct and not re.match(r"https?://(localhost|127\.0\.0\.1)", relay.site):
            print(f"{time.strftime('%H:%M:%S')}  No operator key in ~/.baobid/deployer.json: the website will refuse "
                  "this laptop (401) and show it offline. Put the deployer key there and restart the service.")
    else:
        print(__doc__.split("Console commands")[1].split("Add -v")[0].strip("\n :"))
    print()
    if relay:
        global LIVE
        LIVE = LivePusher(relay)
        if pay:
            warm_up()
            cap_keeper(gw)
        print(f"Live screen: {relay.site}/live  (lots opened from {relay.site}/admin are settled on Sepolia"
              + (")" if pay else ", except with --no-pay)"))
        print()
    typed = queue.Queue()

    def reader():
        for line in sys.stdin:
            typed.put(line.strip())
        typed.put("quit")

    if not service:
        threading.Thread(target=reader, daemon=True).start()
    while True:
        gw.poll()
        if relay and pay:
            learn_wallets(gw)
        if relay:
            relay_once(gw, relay, pay)
        try:
            line = typed.get_nowait()
        except queue.Empty:
            continue
        if line in ("quit", "exit"):
            return 0
        w = line.split()
        if w and w[0] == "claim" and len(w) == 4 and w[1] in ("1", "2"):
            claim(gw, int(w[1]), w[2], w[3])
        elif w and w[0] == "release" and len(w) == 2 and w[1] in ("1", "2"):
            claim(gw, int(w[1]), None, "0")
        elif line:
            gw.send(line)


# ---------------------------------------------------------------- claim

CLAIMS_LOG = os.path.expanduser("~/.baobid/claims.jsonl")


def save_claim(c):
    """Keep a line for every signed claim on the laptop too: which TAG, its limit and nonce.
    Never the name: bidding is anonymous, and the name is only for the TAG's own screen."""
    os.makedirs(os.path.dirname(CLAIMS_LOG), exist_ok=True)
    with open(CLAIMS_LOG, "a") as f:
        f.write(json.dumps({**c, "at": int(time.time())}) + "\n")


class Relay:
    """Claims made on the website: polled from <site>/api/relay, results posted back."""

    def __init__(self, site, poll=True):
        self.site = site.rstrip("/")
        url = urllib.parse.urlsplit(self.site)
        self._https = url.scheme == "https"
        self._host, self._port, self._base = url.hostname, url.port, url.path
        self._local = threading.local()   # one kept-open connection per thread
        self.acct = None
        keyfile = os.path.expanduser("~/.baobid/deployer.json")
        if os.path.exists(keyfile) and not re.match(r"https?://(localhost|127\.0\.0\.1)", self.site):
            from eth_account import Account
            self.acct = Account.from_key(json.load(open(keyfile))["key"])
        self.next_poll = 0
        self.warned = False
        self._got = queue.Queue()     # (pending, open) answers from the polling thread
        if poll:
            threading.Thread(target=self._poller, daemon=True).start()

    def _poller(self):
        """Asks the website every 2 s from its own thread, so a slow answer never
        holds up reading the gateway (and the live screen)."""
        while True:
            try:
                out = self.call("GET")
                if self.warned:
                    print("website relay: connected again")
                self.warned = False
                self._got.put((out.get("pending", []), out.get("open")))
            except Exception as e:
                if not self.warned:
                    print(f"website relay: {e} (retrying every 2 s)")
                    self.warned = True
            time.sleep(2)

    def auth(self):
        """The operator's signature over "BaoBid relay <now>" (just "Bearer dev" for a local site)."""
        if not self.acct:
            return "Bearer dev"
        from eth_account.messages import encode_defunct
        ts = int(time.time())
        sig = self.acct.sign_message(encode_defunct(text=f"BaoBid relay {ts}")).signature.hex()
        return f"BaoBid {ts}.0x{sig.removeprefix('0x')}"

    def call(self, method, body=None, path="/api/relay"):
        """One request on this thread's kept-open connection to the site. A new HTTPS
        connection costs a TCP and a TLS handshake before the first byte, which every
        bid used to pay on its way to the live screen; this pays it once per thread.
        If the site has closed an idle connection, the request is sent again on a new
        one: a closed connection means the site never read it."""
        data = json.dumps(body).encode() if body is not None else None
        headers = {"Authorization": self.auth(), "Content-Type": "application/json", "User-Agent": "baobid-auctioneer"}
        for attempt in (1, 2):
            conn, reused = self._conn()
            try:
                conn.request(method, self._base + path, body=data, headers=headers)
                res = conn.getresponse()
                raw = res.read()
            except (http.client.RemoteDisconnected, ConnectionResetError, BrokenPipeError):
                self._drop()
                if reused and attempt == 1:
                    continue
                raise
            except (OSError, http.client.HTTPException):
                self._drop()
                raise
            if res.will_close:
                self._drop()
            if res.status >= 400:
                raise urllib.error.HTTPError(self.site + path, res.status, res.reason, res.headers, None)
            return json.loads(raw)

    def _conn(self):
        """(this thread's connection, whether it has been used before)"""
        conn = getattr(self._local, "conn", None)
        if conn is not None:
            return conn, True
        cls = http.client.HTTPSConnection if self._https else http.client.HTTPConnection
        self._local.conn = cls(self._host, self._port, timeout=8)
        return self._local.conn, False

    def _drop(self):
        conn = getattr(self._local, "conn", None)
        self._local.conn = None
        if conn is not None:
            conn.close()

    def pending(self):
        """Claims for the TAGs, and a lot the dashboard wants opened (or None)."""
        try:
            return self._got.get_nowait()
        except queue.Empty:
            return [], None

    def report_open(self, req, status, lot=None, detail=None):
        try:
            self.call("POST", {"id": req["id"], "status": status, "lot": lot, "detail": detail}, path="/api/relay/open")
        except Exception as e:
            print(f"website relay: could not report the lot {status}: {e}")

    def report(self, req, status, detail=None, claim=None, nonce=None):
        try:
            self.call("POST", {"tag": req["tag"], "id": req["id"], "status": status, "detail": detail, "claim": claim,
                               "nonce": nonce})
        except Exception as e:
            print(f"website relay: could not report {status}: {e}")


class LivePusher:
    """Passes on every gateway line, and each step taken on Sepolia, to <site>/api/live,
    so the website's live screen shows the auction as it happens. Sends from its own
    thread, so the console never waits on it: a line goes out as soon as it arrives
    (with whatever else came in the same few ms), and a heartbeat at least every 5 s."""

    def __init__(self, relay):
        self.relay = relay
        self.q = queue.Queue()
        self.warned = False
        threading.Thread(target=self.run, daemon=True).start()

    def add(self, text):
        self.q.put({"atMs": int(time.time() * 1000), "text": text})

    def note(self, text):
        self.add("NOTE " + text)

    def run(self):
        last = 0
        while True:
            lines = []
            try:
                lines.append(self.q.get(timeout=0.5))
                time.sleep(0.01)          # gather the lines of the same moment (BID, ACK, PRICE)
            except queue.Empty:
                pass
            while not self.q.empty() and len(lines) < 400:
                lines.append(self.q.get())
            if not lines and time.time() - last < 5:
                continue
            try:
                self.relay.call("POST", {"sentMs": int(time.time() * 1000), "lines": lines}, path="/api/live")
                last = time.time()
                if self.warned:
                    print("website live screen: connected again")
                self.warned = False
            except Exception as e:
                for l in lines[-200:]:  # keep the newest for the next try
                    self.q.put(l)
                if not self.warned:
                    print(f"website live screen: {e} (retrying)")
                    self.warned = True
                time.sleep(2)


LIVE = None      # the LivePusher, when the console runs with --site
SITE_LOTS = {}   # lot number -> (index in gw.lines when it was opened, title): lots opened from the dashboard
_held = set()


def open_from_site(gw, relay, req):
    """The dashboard asked for one of its items to go under the hammer: open it on the gateway."""
    title = re.sub(r"[^\x20-\x7e]", "?", req["title"])[:42]
    print(f"website: open \"{title}\" at {req['startPrice']}, step {req['step']}, {req['seconds']} s")
    relay.report_open(req, "sent")
    for n in (1, 2):   # know every ready TAG's wallet before the lot, while the gateway is idle
        if gw.tag_state(n) == "ready" and not wallet_of(gw, n, timeout=3):
            print(f"website: TAG {n} did not give its wallet yet; a lot it wins may not settle")
    push_caps(gw)      # the gateway may have restarted since the last limits
    start = len(gw.lines)
    gw.send(f"open {req['startPrice']} {req['step']} {req['seconds']} {title}")
    m = gw.wait_for(r"^GW (LOT (\d+) open |ERR .*)", 4)
    if not m or not m.group(1).startswith("LOT"):
        why = m.group(1)[4:] if m else "the gateway did not answer"
        print(f"website: lot not opened ({why})")
        relay.report_open(req, "failed", detail=why)
        return
    lot = int(m.group(2))
    SITE_LOTS[lot] = (start, title)
    if LIVE:
        LIVE.add(f"LINK {lot} {req['itemId']}")
    relay.report_open(req, "open", lot=lot)


_settle_from = 0


def settle_site_lots(gw, pay=True):
    """A lot the dashboard opened was SOLD: record it on Sepolia and have the winning TAG pay."""
    global _settle_from
    while _settle_from < len(gw.lines):
        text = gw.lines[_settle_from][1]
        _settle_from += 1
        m = re.match(r"^GW CLOSE (\d+) SOLD ", text)
        if m and int(m.group(1)) in SITE_LOTS and pay:
            start, title = SITE_LOTS.pop(int(m.group(1)))
            print()
            try:
                settle(gw, m.group(1), start, title)
            except Exception as e:
                print(f"settling lot {m.group(1)} failed: {e}")
                if LIVE:
                    LIVE.note(f"settling lot {m.group(1)} failed: {e}")
            _settle_from = len(gw.lines)


def relay_once(gw, relay, pay=True):
    settle_site_lots(gw, pay)
    pending, open_req = relay.pending()
    if open_req:
        open_from_site(gw, relay, open_req)
    for req in pending:
        if gw.tag_state(req["tag"]) != "ready":
            # keep it waiting on the website until the TAG's link is up (the site gives up after 2 min),
            # and tell the TAG's page why, so whoever tapped the sticker knows what to do
            if req["id"] not in _held:
                _held.add(req["id"])
                print(f"website: claim for TAG {req['tag']} waits until TAG {req['tag']} is READY")
                why = (f"TAG {req['tag']} is not linked to the gateway yet: switch it on and keep it near"
                       if gw.connected else "the gateway is not plugged in to the auction laptop")
                relay.report(req, "waiting", detail=why)
            continue
        what = "claim" if req["name"] else "release"
        print(f"website: {what} for TAG {req['tag']}, limit {req['limit']} units")
        if not clear_for_claim(gw, req["tag"]):
            print(f"TAG {req['tag']}: a lot is under the hammer; the {what} can be made when it ends")
            relay.report(req, "busy", detail="a lot is under the hammer: try again when it ends")
            continue
        relay.report(req, "sent")
        out = claim(gw, req["tag"], req["name"] or None, str(req["limit"] / 1e6),
                    on_sent=lambda nonce: relay.report(req, "sent", nonce=nonce))
        if isinstance(out, dict):
            relay.report(req, "signed", claim={k: out[k] for k in ("name", "limit", "nonce", "sig")})
        else:
            relay.report(req, "busy" if "busy" in out else "declined" if "BID" in out else "failed", detail=out)


def _tag_screen(gw, tag):
    """What TAG `tag` last said its screen shows: idle, open, pending, won or lost (None if unknown)."""
    for _, text in reversed(gw.lines):
        if text == "GW GONE":
            return None
        m = re.match(rf"^{tag}< (?:ST (\w+)|HB \d+ st=(\w+))", text)
        if m:
            return m.group(1) or m.group(2)
    return None


def clear_for_claim(gw, tag, timeout=3.0):
    """Get TAG `tag` onto its waiting screen, the only one where it takes a claim
    (anywhere else it answers "ERR claim busy"). After a lot the gateway keeps the
    result on every TAG until the next lot opens, so ask it to clear the screens,
    as the console's "idle" does. The gateway refuses while a lot is open: then the
    claim has to wait, and this returns False. Asked even when the TAG already shows
    its waiting screen, so the gateway's view of the lot agrees with it (it would
    otherwise put the result back on the TAG in the middle of the claim)."""
    gw.send("idle", show=False)
    m = gw.wait_for(r"^GW (IDLE \d+|ERR lot \d+ is open.*)$", timeout)
    if m and m.group(1).startswith("ERR"):
        return False
    end = time.time() + timeout     # the TAG reports its new screen in a moment
    while _tag_screen(gw, tag) != "idle" and time.time() < end:
        gw.poll()
    return True


def claim(gw, tag, name, limit_eth, on_sent=None):
    """Ask TAG `tag` to be claimed by `name` with a per-bid limit (name None = release).
    The TAG shows the request and signs it only on a BID press; the signature is
    checked against the TAG's own wallet. Returns the CLAIMED fields, or None."""
    from settle import claim_signer, claim_digest, UNIT_WEI
    from decimal import Decimal
    limit = 0 if name is None else int(Decimal(limit_eth) * 10**18) // UNIT_WEI
    gw.send(f"{tag} ADDR", show=False)
    m = gw.wait_for(rf"^{tag}< ADDR (0x[0-9a-fA-F]{{40}}) .*claim=(\d+)", 5)
    if not m:
        print(f"TAG {tag}: no answer (is it switched on and READY?)")
        return "the TAG did not answer"
    wallet, last = m.group(1), int(m.group(2))
    nonce = max(int(time.time()), last + 1)
    word = name if name is not None else "-"
    gw.send(f"{tag} CLAIM {nonce} {limit} {word}", show=False)
    print(f"TAG {tag}: {'claim' if name else 'release'} sent; press BID on TAG {tag} within 30 s")
    d = claim_digest(name or '', limit, nonce)
    print(f"TAG {tag}: its screen shows check {d[2:6]}…{d[-4:]} (EIP-712 Digest {d})")
    if on_sent:
        on_sent(nonce)
    m = gw.wait_for(rf"^{tag}< (CLAIMED {nonce} (\d+) ([0-9a-f]{{128}}) (\S+)|CLAIMNO {nonce} \w+|ERR \S+.*)$", 35)
    if not m or not m.group(1).startswith("CLAIMED"):
        why = m.group(1) if m else "no answer"
        print(f"TAG {tag}: claim not made ({why})")
        return {"CLAIMNO": "nobody pressed BID in time" if "timeout" in why else "a lot opened first",
                "ERR": "the TAG is busy with a lot" if "busy" in why else f"the TAG refused it ({why[4:]})"}.get(
                    why.split()[0], "the TAG did not answer")
    lim, sig, got = int(m.group(2)), m.group(3), m.group(4)
    got = "" if got == "-" else got
    ok = wallet in claim_signer(got, lim, nonce, sig) and got == (name or "") and lim == limit
    print(f"TAG {tag}: {'PASS' if ok else 'FAIL'} claim signed by the TAG's wallet {wallet}: "
          f"{'claimed' if got else 'released'} limit={lim} units nonce={nonce}")
    if ok:
        save_claim({"tag": tag, "wallet": wallet, "claimed": bool(got), "limit": lim, "nonce": nonce})
        return {"tag": tag, "wallet": wallet, "name": got, "limit": lim, "nonce": nonce, "sig": sig}
    return "the signature did not match the TAG's wallet"


# ---------------------------------------------------------------- selftest

def selftest(gw):
    results = []

    def check(name, ok):
        results.append((name, ok))
        print(f"{'PASS' if ok else 'FAIL'}  {name}")
        return ok

    def hb(n, timeout=5.0, **want):
        """Wait for a heartbeat of TAG n whose fields pass the checks in `want`."""
        end = time.time() + timeout
        while time.time() < end:
            for text in gw.poll():
                if not text.startswith(f"{n}< HB "):
                    continue
                f = dict(kv.split("=", 1) for kv in text.split()[3:] if "=" in kv)
                if all(test(f.get(k, "")) for k, test in want.items()):
                    return True
        return False

    check("gateway starts", gw.wait_for(r"^GW READY baobid-gateway", 8) is not None)
    ready = gw.wait_ready(30)
    for n in (1, 2):
        check(f"TAG {n} ready", n in ready)
    if len(ready) < 2:
        print("\nSELFTEST FAIL (switch both TAGs ON)")
        return 1
    bids_before = sum(1 for _, t in gw.lines if re.match(r"^\d< BID ", t))

    gw.send("open 1000 100 30 Selftest lot with a fairly long title")
    m = gw.wait_for(r"^GW LOT (\d+) open price=1000 step=100 secs=30 ", 2)
    check("open -> GW LOT", m is not None)
    lot = m.group(1) if m else "0"
    got = set()
    end = time.time() + 3
    while time.time() < end and len(got) < 2:
        for text in gw.poll():
            mm = re.match(rf"^(\d)< ST open lot={lot} price=1000 lead=0$", text)
            if mm:
                got.add(int(mm.group(1)))
    check("both TAG screens show the lot", got == {1, 2})
    for n in (1, 2):
        check(f"TAG {n} counts down from 30",
              hb(n, st=lambda v: v == "open", lot=lambda v: v == lot, left=lambda v: v.isdigit() and 24 <= int(v) <= 30))

    gw.send("time 12")
    check("time 12 -> GW LEFT", gw.wait_for(rf"^GW LEFT {lot} 12$", 2) is not None)
    for n in (1, 2):
        check(f"TAG {n} countdown follows (12 s)", hb(n, left=lambda v: v.isdigit() and 8 <= int(v) <= 12))

    gw.send("1 IDLE")    # knock TAG 1 out of step on purpose
    check("TAG 1 out of step is noticed and synced", gw.wait_for(r"^GW RESYNC 1 ", 8) is not None)
    check("TAG 1 shows the lot again", gw.wait_for(rf"^1< ST open lot={lot} ", 3) is not None)

    gw.send("close")
    check("close with no bids -> UNSOLD", gw.wait_for(rf"^GW CLOSE {lot} UNSOLD 1000$", 2) is not None)
    got = set()
    end = time.time() + 3
    while time.time() < end and len(got) < 2:
        for text in gw.poll():
            mm = re.match(r"^(\d)< ST idle ", text)
            if mm:
                got.add(int(mm.group(1)))
    check("both TAGs back to WAITING", got == {1, 2})

    gw.send("open 50 5 20 Second lot")
    m = gw.wait_for(r"^GW LOT (\d+) open ", 2)
    check("lot numbers count up", m is not None and int(m.group(1)) == int(lot) + 1)
    gw.send("open 60 5 20 Third lot")
    check("a second open while one is open is refused", gw.wait_for(r"^GW ERR lot \d+ is still open", 2) is not None)
    gw.send("cancel")
    check("cancel -> GW CANCEL", gw.wait_for(r"^GW CANCEL \d+$", 2) is not None)
    check("TAGs back to WAITING after cancel", gw.wait_for(r"^\d< ST idle ", 3) is not None)

    gw.send("open 7 0 30 zero step")
    check("bad open is refused", gw.wait_for(r"^GW ERR usage: open", 2) is not None)
    gw.send("close")
    check("close with no lot is refused", gw.wait_for(r"^GW ERR no lot open$", 2) is not None)

    gw.poll()
    bids_after = sum(1 for _, t in gw.lines if re.match(r"^\d< BID ", t))
    check("no BID without a button press", bids_after == bids_before)
    gw.send("status")
    gw.wait_for(r"^GW STATUS ", 2)

    failed = [n for n, ok in results if not ok]
    print()
    print("SELFTEST " + ("PASS" if not failed else f"FAIL ({len(failed)} of {len(results)})"))
    return 0 if not failed else 1


# ---------------------------------------------------------------- demo

_SETTLER = None
_SETTLER_LOCK = threading.Lock()
WALLETS = {}    # TAG number -> its wallet address (asked once, it never changes)


def get_settler(log=print):
    """One Sepolia connection for the whole session, made ahead of time (warm_up),
    so a SOLD lot goes on chain without waiting for it."""
    global _SETTLER
    with _SETTLER_LOCK:
        if _SETTLER is None:
            from settle import Settler
            _SETTLER = Settler(log=log)
        _SETTLER.log = log
        return _SETTLER


def warm_up():
    def run():
        try:
            st = get_settler()
            st.pay_window()
        except Exception as e:
            print(f"Sepolia: not reachable yet ({e}); will try again at the first SOLD lot")
    threading.Thread(target=run, daemon=True).start()


WALLET_RETRY = {}   # TAG number -> when to ask again for a wallet that did not come back in time
WALLET_RETRY_S = 15
_now = time.time    # (a test stands in its own clock)
CAPS = {}           # TAG number -> most its wallet can pay, in units (balance less the payment's gas)


def push_caps(gw):
    for n, units in CAPS.items():
        gw.send(f"cap {n} {units}", show=False)


def cap_keeper(gw):
    """Every 10 s: each wallet's balance -> the gateway's per-TAG bid limit, so a TAG
    can never bid more than it can pay (the gateway refuses the bid: NAK wallet)."""
    from settle import PAY_GAS, UNIT_WEI

    def run():
        warned = False
        while True:
            try:
                st = get_settler()
                base = st.w3.eth.get_block("latest")["baseFeePerGas"]
                reserve = PAY_GAS * (3 * base + st.w3.to_wei(1.5, "gwei"))
                for n, w in list(WALLETS.items()):
                    CAPS[n] = max(0, st.balance(w) - reserve) // UNIT_WEI
                push_caps(gw)
                warned = False
            except Exception as e:
                if not warned:
                    print(f"wallet limits: could not read balances ({e}); retrying")
                    warned = True
            time.sleep(10)

    threading.Thread(target=run, daemon=True).start()


def learn_wallets(gw):
    """Ask each READY TAG for its wallet (from the console's own loop). A TAG that does
    not answer in time (say its Bluetooth link dropped just then) is asked again every
    WALLET_RETRY_S seconds: without its wallet, a lot it wins cannot be settled on chain."""
    for n in (1, 2):
        if n in WALLETS or gw.tag_state(n) != "ready" or _now() < WALLET_RETRY.get(n, 0):
            continue
        if wallet_of(gw, n, timeout=2):
            WALLET_RETRY.pop(n, None)
        else:
            WALLET_RETRY[n] = _now() + WALLET_RETRY_S


def wallet_of(gw, n, timeout=3):
    if n not in WALLETS:
        gw.send(f"{n} ADDR", show=False)
        a = gw.wait_for(rf"^{n}< ADDR (0x[0-9a-fA-F]{{40}})", timeout)
        if a:
            WALLETS[n] = a.group(1)
    return WALLETS.get(n)


def settle(gw, lot, start, title, walk_away=False):
    """Hammer on chain and payment from the winning TAG, through the gateway.

    The TAG is asked to pay as soon as the hammer is SENT (not mined): its BID press
    and the block happen at the same time, and the payment is broadcast once the
    hammer is in. Whatever goes wrong, the TAGs are never left on "waiting to pay":
    the gateway is told to clear their screens."""
    lot = int(lot)

    def say(msg):
        print(f"{time.strftime('%H:%M:%S')}  {msg}")
        if LIVE:
            LIVE.note(msg)

    def give_up(note, why):
        say(why)
        gw.send(f"paynote {note}"[:30], show=False)
        end = time.time() + 5          # let the note be read, then clear the TAGs' screens
        while time.time() < end:
            gw.poll()
        gw.send("idle", show=False)
        return 1

    try:
        return _settle(gw, lot, start, title, walk_away, say, give_up)
    except Exception as e:
        return give_up("not settled", f"settling lot {lot} failed: {e}")


def _settle(gw, lot, start, title, walk_away, say, give_up):
    from settle import UNIT_WEI, calldata_digest

    def lines_since(i):
        return [t for _, t in gw.lines[i:]]

    m = None
    for t in lines_since(start):
        m = re.match(rf"^GW CLOSE {lot} SOLD (\d) (\d+)$", t) or m
    if not m:
        say("Lot not sold: nothing to pay.")
        return 1
    winner, price = int(m.group(1)), int(m.group(2))

    def bid_sig(n, amount):
        for t in reversed(lines_since(start)):
            b = re.match(rf"^{n}< BID {lot} {amount} \d+ ([0-9a-f]{{128}})$", t)
            if b:
                return b.group(1)
        return None

    # the runner-up: the other TAG's highest accepted bid
    runner = None
    for t in lines_since(start):
        r = re.match(rf"^GW BID {lot} (\d) (\d+) ACK$", t)
        if r and int(r.group(1)) != winner and (runner is None or int(r.group(2)) > runner[1]):
            runner = (int(r.group(1)), int(r.group(2)))

    wallet = wallet_of(gw, winner, timeout=8)   # the TAG may still be busy with the hammer
    if not wallet:
        return give_up("not settled", f"Lot {lot} was not settled on chain.")
    sig = bid_sig(winner, price)
    if not sig:
        return give_up("bid not signed", "No signed bid for the winning amount; cannot settle.")

    st = get_settler(say)
    window = st.pay_window()

    def quote(n, amount):
        """The PAY line's numbers, or None (said why) when the wallet cannot cover it."""
        nonce, gas, fee, tip, bal = st.pay_quote(WALLETS[n], amount)
        need = amount * UNIT_WEI + gas * fee
        if bal < need:
            say(f"TAG {n}'s wallet holds {bal / 1e18:.5f} ETH but this lot needs {need / 1e18:.5f}: "
                f"send Sepolia ETH to {WALLETS[n]}")
            return None
        return nonce, gas, fee, tip

    q = quote(winner, price)
    if not q:
        return give_up(f"TAG {winner} wallet low", "Not recorded on chain, so the lot can be run again.")

    gw.send("paynote recording on chain", show=False)
    hammer = st.hammer_send(lot, price, sig, wallet, title)

    def attempt(n, amount, seconds, q, hammer=None):
        nonce, gas, fee, tip = q
        pay_line = f"{n} PAY {lot} {amount} {nonce} {gas} {fee} {tip}"
        gw.send(pay_line, show=False)
        gw.send(f"paynote TAG {n}: BID to pay", show=False)  # the gateway shows 21 characters
        say(f"TAG {n}: press BID to pay {amount / 1e6} ETH ({seconds} s)")
        d = calldata_digest(lot)
        print(f"TAG {n}: its screen shows check {d[2:6]}…{d[-4:]} (Calldata Digest {d})")
        hammer_ok = None if hammer else True
        end, last_resend, last_check = time.time() + seconds, time.time(), 0
        while time.time() < end:
            if hammer_ok is None and time.time() - last_check > 2:
                last_check = time.time()
                hammer_ok = st.mined(hammer)
                if hammer_ok:
                    say(f"hammer: lot {lot} closed on chain")
                elif hammer_ok is False:
                    raise RuntimeError("the hammer transaction reverted")
            for t in gw.poll():
                p = re.match(rf"^{n}< PAYTX {lot} {nonce} ([0-9a-f]{{128}})$", t)
                if p:
                    gw.send("paynote paying on Sepolia...", show=False)
                    if hammer_ok is None:           # the press came before the block: wait for it
                        if not st.wait_mined(hammer):
                            raise RuntimeError("the hammer transaction reverted")
                        say(f"hammer: lot {lot} closed on chain")
                    ok, url = st.broadcast(lot, amount, nonce, gas, fee, tip, p.group(1), WALLETS[n])
                    gw.send(f"{n} PAID {lot} {'ok' if ok else 'fail'}", show=False)
                    gw.send(f"paynote {'PAID ' + str(amount / 1e6) + ' ETH' if ok else 'payment failed'}", show=False)
                    say(("PAID" if ok else "PAYMENT FAILED") + f": TAG {n}, {amount / 1e6} ETH  {url}")
                    left = st.balance(WALLETS[n]) / 1e18
                    if left < 0.01:
                        say(f"TAG {n}'s wallet has {left:.5f} ETH left: top it up before the next lots")
                    return ok
                # the TAG lost the request (a resync re-sends the lot): ask again
                if re.match(rf"^{n}< HB .* st=won .*pay=0", t) and time.time() - last_resend > 3:
                    gw.send(pay_line, show=False)
                    last_resend = time.time()
        return False

    if walk_away:
        gw.send(f"paynote TAG {winner} walked away", show=False)
        say(f"TAG {winner} walks away (--walk-away): it is not asked to pay; waiting out the {window} s pay window")
        st.wait_mined(hammer)
    elif attempt(winner, price, window - 10, q, hammer):
        return 0
    else:
        say(f"TAG {winner} did not pay in time.")
    if not runner or not bid_sig(*runner) or not wallet_of(gw, runner[0]):
        return give_up("not paid", "No runner-up bid to offer the lot to.")
    n2, amount2 = runner
    q2 = quote(n2, amount2)
    if not q2:
        return give_up(f"TAG {n2} wallet low", f"TAG {n2} cannot pay either.")
    gw.send(f"paynote offering to TAG {n2}", show=False)
    st.offer_runner_up(lot, amount2, bid_sig(n2, amount2), WALLETS[n2])
    gw.send(f"award {n2} {amount2}", show=False)
    time.sleep(1)
    if attempt(n2, amount2, window - 10, quote(n2, amount2) or q2):
        return 0
    return give_up("not paid", f"TAG {n2} did not pay either.")


def demo(gw, seconds, price, step, title, pay=True, walk_away=False):
    gw.wait_for(r"^GW READY baobid-gateway", 8)
    ready = gw.wait_ready(30)
    if len(ready) < 2:
        print(f"Only TAG {sorted(ready)} ready; going ahead anyway.")
    start = len(gw.lines)
    gw.send(f"open {price} {step} {seconds} {title}")
    m = gw.wait_for(r"^GW LOT (\d+) open ", 3)
    if not m:
        print("The gateway did not open the lot.")
        return 1
    lot = m.group(1)
    print(f"Press BID on TAG 1 and TAG 2. The lot closes in {seconds} s.")
    m = gw.wait_for(rf"^GW CLOSE {lot} .*$", seconds + 15)
    time.sleep(0.5)
    gw.poll()

    lines = gw.lines[start:]
    print()
    for n in (1, 2):
        presses = sum(1 for _, t in lines if t.startswith(f"{n}< BTN "))
        bids = [(at, t) for at, t in lines if t.startswith(f"{n}< BID ")]
        acks = sum(1 for _, t in lines if re.match(rf"^GW BID {lot} {n} \d+ ACK$", t))
        late = sum(1 for _, t in lines if re.match(rf"^GW BID {lot} {n} \d+ NAK stale", t))
        other = sum(1 for _, t in lines if re.match(rf"^GW BID {lot} {n} \d+ NAK (?!stale)", t))
        trips = []
        for at, t in bids:
            amount = t.split()[3]       # "1< BID <lot> <amount> <nonce>"
            for at2, t2 in lines:
                if at2 >= at and re.match(rf"^{n}< ST open lot={lot} price={amount} lead=1$", t2):
                    trips.append((at2 - at) * 1000)
                    break
        rt = f"; bid -> TAG screen says YOU LEAD in {min(trips):.0f}-{max(trips):.0f} ms" if trips else ""
        print(f"TAG {n}: {presses} presses, {len(bids)} bids, {acks} accepted, {late} too late, {other} other refusals{rt}")
    if m:
        print(describe(m.group(0)))
    if pay and m and " SOLD " in m.group(0):
        print()
        return settle(gw, lot, start, title, walk_away)
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("mode", nargs="?", default="console", choices=["console", "selftest", "demo", "claim"])
    ap.add_argument("--port", default="auto", help="the gateway's serial port, or auto (default): found by itself, and found again after a replug")
    ap.add_argument("--seconds", type=int, default=60)
    ap.add_argument("--price", type=int, default=1000)
    ap.add_argument("--step", type=int, default=100)
    ap.add_argument("--title", default="Vintage film camera")
    ap.add_argument("--no-pay", action="store_true", help="demo, console --site: skip the Sepolia payment")
    ap.add_argument("--walk-away", action="store_true", help="demo: the winner is not asked to pay, so the runner-up gets the lot")
    ap.add_argument("--tag", type=int, choices=[1, 2], default=1, help="claim: which TAG")
    ap.add_argument("--name", help="claim: the owner's name (1-12 of A-Z a-z 0-9 . _ -)")
    ap.add_argument("--limit", default="0.01", help="claim: most the TAG may bid, in ETH")
    ap.add_argument("--release", action="store_true", help="claim: free the TAG instead")
    ap.add_argument("--site", help="console: pass on claims made on this website, e.g. https://baobid.vercel.app")
    ap.add_argument("--service", action="store_true",
                    help="console: run with no terminal (tools/auctioneer-service.sh): never quits on closed input")
    ap.add_argument("-v", "--verbose", action="count", default=0)
    args = ap.parse_args()
    if args.service:
        sys.stdout.reconfigure(line_buffering=True)   # the log file shows each line as it happens
    gw = Gateway(args.port, args.verbose)
    if args.mode == "selftest":
        sys.exit(selftest(gw))
    if args.mode == "claim":
        if not args.release and not args.name:
            ap.error("claim needs --name (or --release)")
        if gw.wait_for(rf"^GW TAG {args.tag} ready$", 30) is None:
            print(f"TAG {args.tag} is not ready")
            sys.exit(1)
        sys.exit(0 if isinstance(claim(gw, args.tag, None if args.release else args.name, args.limit), dict) else 1)
    if args.mode == "demo":
        sys.exit(demo(gw, args.seconds, args.price, args.step, args.title, not args.no_pay, args.walk_away))
    sys.exit(console(gw, Relay(args.site) if args.site else None, not args.no_pay, args.service))


if __name__ == "__main__":
    main()
