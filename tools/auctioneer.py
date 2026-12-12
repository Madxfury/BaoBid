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
                                         claims made on the website (tap-to-claim); it signs in
                                         to the site with the operator key in ~/.baobid/deployer.json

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
import json
import os
import queue
import re
import sys
import threading
import time
import urllib.request

import serial


class Gateway:
    def __init__(self, port, verbose=False):
        self.ser = serial.Serial()
        self.ser.port = port
        self.ser.baudrate = 115200
        self.ser.timeout = 0.01
        self.ser.dtr = False
        self.ser.rts = False
        self.ser.open()
        self.t0 = time.time()
        self.buf = b""
        self.lines = []
        self.verbose = verbose
        self.show_status_until = 0

    def stamp(self):
        return f"{time.time() - self.t0:8.3f}"

    def send(self, line, show=True):
        self.ser.write((line + "\n").encode())
        if line.strip() == "status":
            self.show_status_until = time.time() + 1.5
        if show and self.verbose:
            print(f"{self.stamp()}  laptop -> gateway  {line}")

    def poll(self):
        self.buf += self.ser.read(4096)
        new = []
        while b"\n" in self.buf:
            raw, self.buf = self.buf.split(b"\n", 1)
            text = raw.decode(errors="replace").strip()
            if not text:
                continue
            self.lines.append((time.time(), text))
            new.append(text)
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
        return f"TAG {tag} bid {amount}: refused, lot {lot} is closed"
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

def console(gw, relay=None):
    print(__doc__.split("Console commands")[1].split("Add -v")[0].strip("\n :"))
    print()
    typed = queue.Queue()

    def reader():
        for line in sys.stdin:
            typed.put(line.strip())
        typed.put("quit")

    threading.Thread(target=reader, daemon=True).start()
    while True:
        gw.poll()
        if relay:
            relay_once(gw, relay)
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

    def __init__(self, site):
        self.site = site.rstrip("/")
        self.acct = None
        keyfile = os.path.expanduser("~/.baobid/deployer.json")
        if os.path.exists(keyfile) and not re.match(r"https?://(localhost|127\.0\.0\.1)", self.site):
            from eth_account import Account
            self.acct = Account.from_key(json.load(open(keyfile))["key"])
        self.next_poll = 0
        self.warned = False

    def auth(self):
        """The operator's signature over "BaoBid relay <now>" (just "Bearer dev" for a local site)."""
        if not self.acct:
            return "Bearer dev"
        from eth_account.messages import encode_defunct
        ts = int(time.time())
        sig = self.acct.sign_message(encode_defunct(text=f"BaoBid relay {ts}")).signature.hex()
        return f"BaoBid {ts}.0x{sig.removeprefix('0x')}"

    def call(self, method, body=None):
        req = urllib.request.Request(self.site + "/api/relay", method=method,
                                     data=json.dumps(body).encode() if body is not None else None,
                                     headers={"Authorization": self.auth(), "Content-Type": "application/json",
                                              "User-Agent": "baobid-auctioneer"})
        with urllib.request.urlopen(req, timeout=8) as res:
            return json.loads(res.read())

    def pending(self):
        if time.time() < self.next_poll:
            return []
        self.next_poll = time.time() + 2
        try:
            out = self.call("GET")
            self.warned = False
            return out.get("pending", [])
        except Exception as e:
            if not self.warned:
                print(f"website relay: {e} (retrying every 2 s)")
                self.warned = True
            return []

    def report(self, req, status, detail=None, claim=None, nonce=None):
        try:
            self.call("POST", {"tag": req["tag"], "id": req["id"], "status": status, "detail": detail, "claim": claim,
                               "nonce": nonce})
        except Exception as e:
            print(f"website relay: could not report {status}: {e}")


_held = set()


def relay_once(gw, relay):
    for req in relay.pending():
        if gw.tag_state(req["tag"]) != "ready":
            # keep it waiting on the website until the TAG's link is up (the site gives up after 2 min)
            if req["id"] not in _held:
                _held.add(req["id"])
                print(f"website: claim for TAG {req['tag']} waits until TAG {req['tag']} is READY")
            continue
        what = "claim" if req["name"] else "release"
        print(f"website: {what} for TAG {req['tag']}, limit {req['limit']} units")
        relay.report(req, "sent")
        out = claim(gw, req["tag"], req["name"] or None, str(req["limit"] / 1e6),
                    on_sent=lambda nonce: relay.report(req, "sent", nonce=nonce))
        if isinstance(out, dict):
            relay.report(req, "signed", claim={k: out[k] for k in ("name", "limit", "nonce", "sig")})
        else:
            relay.report(req, "busy" if "busy" in out else "declined" if "BID" in out else "failed", detail=out)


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

def settle(gw, lot, start, title, walk_away=False):
    """Hammer on chain and payment from the winning TAG, through the gateway."""
    from settle import Settler, UNIT_WEI
    lot = int(lot)

    def say(msg):
        print(f"{time.strftime('%H:%M:%S')}  {msg}")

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

    wallets = {}
    for n in (1, 2):
        gw.send(f"{n} ADDR", show=False)
        a = gw.wait_for(rf"^{n}< ADDR (0x[0-9a-fA-F]{{40}})", 4)
        if a:
            wallets[n] = a.group(1)
    if winner not in wallets:
        say(f"TAG {winner} did not tell its wallet address; cannot settle.")
        return 1

    # the runner-up: the other TAG's highest accepted bid
    runner = None
    for t in lines_since(start):
        r = re.match(rf"^GW BID {lot} (\d) (\d+) ACK$", t)
        if r and int(r.group(1)) != winner and (runner is None or int(r.group(2)) > runner[1]):
            runner = (int(r.group(1)), int(r.group(2)))

    st = Settler(log=say)
    window = st.pay_window()
    gw.send("paynote recording on chain", show=False)
    sig = bid_sig(winner, price)
    if not sig:
        say("No signed bid for the winning amount; cannot settle.")
        return 1
    st.hammer(lot, price, sig, wallets[winner], title)

    def attempt(n, amount, seconds):
        wallet = wallets[n]
        nonce, gas, fee, tip = st.pay_request(lot, amount, wallet)
        pay_line = f"{n} PAY {lot} {amount} {nonce} {gas} {fee} {tip}"
        gw.send(pay_line, show=False)
        gw.send(f"paynote TAG {n}: BID to pay", show=False)  # the gateway shows 21 characters
        say(f"TAG {n}: press BID to pay {amount / 1e6} ETH ({seconds} s)")
        from settle import calldata_digest
        d = calldata_digest(lot)
        print(f"TAG {n}: its screen shows check {d[2:6]}…{d[-4:]} (Calldata Digest {d})")
        end, last_resend = time.time() + seconds, time.time()
        while time.time() < end:
            for t in gw.poll():
                p = re.match(rf"^{n}< PAYTX {lot} {nonce} ([0-9a-f]{{128}})$", t)
                if p:
                    gw.send("paynote paying on Sepolia...", show=False)
                    ok, url = st.broadcast(lot, amount, nonce, gas, fee, tip, p.group(1), wallet)
                    gw.send(f"{n} PAID {lot} {'ok' if ok else 'fail'}", show=False)
                    gw.send(f"paynote {'PAID ' + str(amount / 1e6) + ' ETH' if ok else 'payment failed'}", show=False)
                    say(("PAID" if ok else "PAYMENT FAILED") + f": TAG {n}, {amount / 1e6} ETH  {url}")
                    return ok
                # the TAG lost the request (a resync re-sends the lot): ask again
                if re.match(rf"^{n}< HB .* st=won .*pay=0", t) and time.time() - last_resend > 3:
                    gw.send(pay_line, show=False)
                    last_resend = time.time()
        return False

    if walk_away:
        gw.send(f"paynote TAG {winner} walked away", show=False)
        say(f"TAG {winner} walks away (--walk-away): it is not asked to pay; waiting out the {window} s pay window")
    elif attempt(winner, price, window - 10):
        return 0
    else:
        say(f"TAG {winner} did not pay in time.")
    if not runner or runner[0] not in wallets or not bid_sig(*runner):
        gw.send("paynote not paid", show=False)
        say("No runner-up bid to offer the lot to.")
        return 1
    n2, amount2 = runner
    gw.send(f"paynote offering to TAG {n2}", show=False)
    st.offer_runner_up(lot, amount2, bid_sig(n2, amount2), wallets[n2])
    gw.send(f"award {n2} {amount2}", show=False)
    time.sleep(1)
    if attempt(n2, amount2, window - 10):
        return 0
    gw.send("paynote not paid", show=False)
    say(f"TAG {n2} did not pay either.")
    return 1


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
    ap.add_argument("--port", default="/dev/cu.usbserial-10")
    ap.add_argument("--seconds", type=int, default=60)
    ap.add_argument("--price", type=int, default=1000)
    ap.add_argument("--step", type=int, default=100)
    ap.add_argument("--title", default="Vintage film camera")
    ap.add_argument("--no-pay", action="store_true", help="demo: skip the Sepolia payment")
    ap.add_argument("--walk-away", action="store_true", help="demo: the winner is not asked to pay, so the runner-up gets the lot")
    ap.add_argument("--tag", type=int, choices=[1, 2], default=1, help="claim: which TAG")
    ap.add_argument("--name", help="claim: the owner's name (1-12 of A-Z a-z 0-9 . _ -)")
    ap.add_argument("--limit", default="0.01", help="claim: most the TAG may bid, in ETH")
    ap.add_argument("--release", action="store_true", help="claim: free the TAG instead")
    ap.add_argument("--site", help="console: pass on claims made on this website, e.g. https://baobid.vercel.app")
    ap.add_argument("-v", "--verbose", action="count", default=0)
    args = ap.parse_args()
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
    sys.exit(console(gw, Relay(args.site) if args.site else None))


if __name__ == "__main__":
    main()
