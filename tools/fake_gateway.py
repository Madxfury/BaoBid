#!/usr/bin/env python3
"""Stand-in for the BaoBid gateway, talking to one TAG over its XIAO's USB port.

Needs pyserial. Two modes:

  selftest   Checks the TAG's messages and screens without anyone pressing BID.
             Ends with PASS or FAIL.
  demo       Runs one short auction against a simulated rival bidder.
             Press BID on the TAG to bid; the lot closes after --seconds.
  buttontest No lot open; press BID as often as you like for --seconds.
             Prints every press and every time the button pin went low.

  python3 fake_gateway.py selftest --port /dev/cu.usbmodem101
  python3 fake_gateway.py demo --port /dev/cu.usbmodem101 --seconds 60

Lines on the wire are described in tag/README.md.
"""

import argparse
import random
import re
import sys
import time

import serial


class Tag:
    def __init__(self, port):
        self.ser = serial.Serial(port, 115200, timeout=0.01)
        self.t0 = time.time()
        self.buf = b""
        self.lines = []          # every line seen, (time, text)
        self.last_hb = {}

    def stamp(self):
        return f"{time.time() - self.t0:8.3f}"

    def send(self, line):
        self.ser.write((line + "\n").encode())
        print(f"{self.stamp()}  gateway -> TAG   {line}")

    def poll(self, quiet_hb=True):
        """Read what has arrived; return the new lines."""
        self.buf += self.ser.read(4096)
        new = []
        while b"\n" in self.buf:
            raw, self.buf = self.buf.split(b"\n", 1)
            text = raw.decode(errors="replace").strip()
            if not text:
                continue
            self.lines.append((time.time(), text))
            new.append(text)
            if text.startswith("D> HB "):
                self.last_hb = dict(kv.split("=", 1) for kv in text.split()[3:] if "=" in kv)
                if quiet_hb:
                    continue
            print(f"{self.stamp()}  TAG -> gateway   {text}")
        return new

    def wait_for(self, pattern, timeout=4.0):
        """Wait for a line matching the regex; return its match or None."""
        end = time.time() + timeout
        rx = re.compile(pattern)
        while time.time() < end:
            for text in self.poll():
                m = rx.search(text)
                if m:
                    return m
        return None

    def wait_hb(self, timeout=5.0, **want):
        """Wait for a heartbeat whose fields match `want`."""
        end = time.time() + timeout
        while time.time() < end:
            for text in self.poll():
                if text.startswith("D> HB ") and all(self.last_hb.get(k) == str(v) for k, v in want.items()):
                    return True
        return False


def selftest(tag):
    results = []

    def check(name, ok):
        results.append((name, ok))
        print(f"{'PASS' if ok else 'FAIL'}  {name}")

    print("Waiting for the TAG ...")
    check("Dabao heartbeat arrives", tag.wait_for(r"^D> HB ", 6) is not None)
    bids_before = sum(1 for _, t in tag.lines if t.startswith("D> BID "))

    tag.send("IDLE")
    check("IDLE -> waiting screen", tag.wait_hb(st="idle"))

    tag.send("LOT 7 1000 100 Vintage film camera with leather case")
    check("LOT -> ST line right away", tag.wait_for(r"^D> ST open lot=7 price=1000 lead=0$", 1.0) is not None)
    check("LOT opens the lot", tag.wait_hb(st="open", lot=7, price=1000, lead=0))

    tag.send("PRICE 7 1200 0")
    check("PRICE from a rival updates the price", tag.wait_hb(st="open", price=1200, lead=0))

    tag.send("PRICE 7 1300 1")
    check("PRICE with lead=1 shows YOU LEAD", tag.wait_hb(lead=1, price=1300))

    tag.send("LEFT 7 90")
    ok = False
    end = time.time() + 5
    while time.time() < end and not ok:
        for text in tag.poll():
            if text.startswith("D> HB ") and 80 <= int(tag.last_hb.get("left", "0")) <= 90:
                ok = True
    check("LEFT starts the countdown", ok)

    tag.send("PRICE 99 5000 0")
    check("PRICE for another lot is ignored", tag.wait_hb(lot=7, price=1300))

    tag.send("LOT 7 abc 100 bad")
    check("bad LOT is refused with ERR", tag.wait_for(r"^D> ERR LOT") is not None)

    tag.send("lockdown")
    check("XIAO refuses non-gateway words", tag.wait_for(r"^X> refused( \(\w+\))?: lockdown") is not None)

    tag.send("PING")
    check("PING -> PONG", tag.wait_for(r"^D> PONG") is not None)

    tag.send("CLOSE 7 WON 1300")
    check("CLOSE WON -> won screen", tag.wait_hb(st="won", price=1300))
    time.sleep(1.5)

    tag.send("LOT 8 50 5 Hand-painted mug")
    tag.wait_hb(st="open", lot=8)
    tag.send("CLOSE 8 LOST 80")
    check("CLOSE LOST -> sold screen", tag.wait_hb(st="lost", lot=8, price=80))

    seq_ok = True
    for i in range(30):                      # link still clean after all that
        tag.ser.write(f"T {i} check-{i * 37}\n".encode())
        if not tag.wait_for(rf"^D> E T {i} check-{i * 37}$", 2):
            seq_ok = False
            break
    check("30 link echoes intact", seq_ok)

    hbs = [(int(t.split()[2]), int(t.split("tick=")[1].split()[0])) for _, t in tag.lines
           if t.startswith("D> HB ") and "tick=" in t]
    if len(hbs) >= 2:
        (s0, k0), (s1, k1) = hbs[0], hbs[-1]
        rate = (k1 - k0) / max(1, s1 - s0)
        print(f"      button timer: {rate:.0f} samples per second")
        check("button timer runs at 1 kHz", 900 <= rate <= 1100)

    loops = [int(t.split("loop=")[1].split()[0]) for _, t in tag.lines if t.startswith("D> HB ") and "loop=" in t]
    if loops:
        print(f"      main loop worst case per heartbeat: {loops[-8:]} ms, OLED I2C {tag.last_hb.get('i2c')} kHz")
        check("main loop never stalls over 60 ms", max(loops[-5:]) <= 60)

    tag.poll()
    bids_after = sum(1 for _, t in tag.lines if t.startswith("D> BID "))
    check("no BID without a button press", bids_after == bids_before)

    tag.send("IDLE")
    tag.wait_hb(st="idle")
    failed = [n for n, ok in results if not ok]
    print()
    print("SELFTEST " + ("PASS" if not failed else f"FAIL ({len(failed)} of {len(results)})"))
    return 0 if not failed else 1


def demo(tag, seconds):
    lot, price, step = 1, 1000, 100
    title = "Vintage film camera"
    rival_max = 2500
    leader = None                     # None, "tag" or "rival"
    rival_next = time.time() + 6
    end = time.time() + seconds
    stats = {"presses": 0, "bids": 0, "accepted": 0, "too_late": 0, "lags": [], "screen_ms": [], "runs": []}
    waiting_screen = None             # (sent at, expected ST text) to time gateway -> screen

    print(f"Auction of '{title}' for {seconds} s. Press BID on the TAG to bid.")
    tag.send("IDLE")
    time.sleep(0.5)
    tag.send(f"LOT {lot} {price} {step} {title}")
    tag.send(f"LEFT {lot} {seconds}")
    next_left = time.time() + 10

    while time.time() < end:
        for text in tag.poll():
            if waiting_screen and text == waiting_screen[1]:
                stats["screen_ms"].append(int((time.time() - waiting_screen[0]) * 1000))
                waiting_screen = None
            m = re.match(r"^D> RUN (\d+) c=(\d) h=(\d)$", text)
            if m:
                stats["runs"].append(tuple(map(int, m.groups())))
                continue
            m = re.match(r"^D> BTN \d+ .*lag=(\d+)", text)
            if m:
                stats["presses"] += 1
                stats["lags"].append(int(m.group(1)))
                continue
            m = re.match(r"^D> BID (\d+) (\d+) (\d+)(?: [0-9a-f]{128})?$", text)
            if not m:
                continue
            stats["bids"] += 1
            b_lot, amount, nonce = map(int, m.groups())
            if b_lot != lot:
                tag.send(f"NAK {b_lot} closed")
            elif amount != price + step:
                stats["too_late"] += 1
                tag.send(f"NAK {lot} stale {price}")
                print(f"** TAG bid {amount} arrived after the rival's {price}: too late")
            else:
                stats["accepted"] += 1
                price, leader = amount, "tag"
                tag.send(f"ACK {lot} {price}")
                waiting_screen = (time.time(), f"D> ST open lot={lot} price={price} lead=1")
                print(f"** TAG leads at {price} (bid nonce {nonce})")
                rival_next = time.time() + random.uniform(3, 8)

        if time.time() >= next_left:          # keep the TAG's countdown in step
            next_left = time.time() + 10
            tag.send(f"LEFT {lot} {max(0, int(end - time.time()))}")

        if time.time() >= rival_next and leader != "rival" and price + step <= rival_max:
            price, leader = price + step, "rival"
            tag.send(f"PRICE {lot} {price} 0")
            waiting_screen = (time.time(), f"D> ST open lot={lot} price={price} lead=0")
            print(f"** rival bids {price}")
            rival_next = time.time() + 1e9   # rival waits until outbid

    result = "WON" if leader == "tag" else "LOST"
    tag.send(f"CLOSE {lot} {result} {price}")
    time.sleep(0.3)
    tag.poll()
    print(f"Lot closed: {result} at {price}")
    lags = stats["lags"] or [0]
    scr = stats["screen_ms"] or [0]
    print(f"Presses {stats['presses']}, bids {stats['bids']}, accepted {stats['accepted']}, "
          f"too late {stats['too_late']}; press handled after {max(lags)} ms at worst; "
          f"gateway message on the TAG screen after {min(scr)}-{max(scr)} ms")
    runs = stats["runs"]
    print(f"BID pin went low {len(runs)} times: {sum(1 for r in runs if r[1])} counted as presses, "
          f"{sum(1 for r in runs if not r[1])} not counted {[r for r in runs if not r[1]][:20]}")
    return 0


def buttontest(tag, seconds):
    print(f"Button test for {seconds} s: press BID at your own pace, and count your presses.")
    tag.send("IDLE")
    end = time.time() + seconds
    runs, presses = [], 0
    while time.time() < end:
        for text in tag.poll():
            m = re.match(r"^D> RUN (\d+) c=(\d) h=(\d)$", text)
            if m:
                runs.append(tuple(map(int, m.groups())))
            elif text.startswith("D> BTN "):
                presses += 1
    tag.wait_hb(timeout=3)
    counted = sum(1 for r in runs if r[1])
    short = [r[0] for r in runs if not r[1] and not r[2]]
    while_held = [r[0] for r in runs if not r[1] and r[2]]
    print()
    print(f"Button pin went low {len(runs)} times; {counted} counted as presses (BTN lines: {presses}).")
    print(f"  too short to count (<2 ms): {len(short)} {short[:20]}")
    print(f"  ignored because still 'held' from the press before: {len(while_held)} {while_held[:20]}")
    if runs:
        lens = sorted(r[0] for r in runs if r[1])
        if lens:
            print(f"  press lengths (ms): shortest {lens[0]}, median {lens[len(lens) // 2]}, longest {lens[-1]}")
    print(f"  now: held={tag.last_hb.get('held')} pin={tag.last_hb.get('pin')} dropped RUN lines={tag.last_hb.get('rdrop')}")
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("mode", choices=["selftest", "demo", "buttontest"])
    ap.add_argument("--port", default="/dev/cu.usbmodem101")
    ap.add_argument("--seconds", type=int, default=60)
    args = ap.parse_args()
    tag = Tag(args.port)
    time.sleep(0.3)
    tag.poll()
    if args.mode == "selftest":
        sys.exit(selftest(tag))
    if args.mode == "buttontest":
        sys.exit(buttontest(tag, args.seconds))
    sys.exit(demo(tag, args.seconds))


if __name__ == "__main__":
    main()
