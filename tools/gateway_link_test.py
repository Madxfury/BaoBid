#!/usr/bin/env python3
"""Check the gateway's Bluetooth links to TAG 1 and TAG 2 (gateway step 1).

Talks to the gateway over its USB port (needs pyserial). Opening the port
restarts the gateway, so this also checks that both TAGs reconnect.

  python3 gateway_link_test.py               # full check, ends with PASS or FAIL
  python3 gateway_link_test.py watch         # just print what the gateway says
  python3 gateway_link_test.py watch -v      # ... including TAG heartbeats

No button presses needed; both TAGs must be switched ON.
Lines on the USB link are described in gateway/README.md.
"""

import argparse
import re
import sys
import time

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

    def stamp(self):
        return f"{time.time() - self.t0:8.3f}"

    def send(self, line, show=True):
        self.ser.write((line + "\n").encode())
        if show:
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
            quiet = re.match(r"^\d< HB ", text) or re.match(r"^\d> T ", text) or re.match(r"^\d< E T ", text)
            if self.verbose or not quiet:
                print(f"{self.stamp()}  {text}")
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


def linktest(gw):
    results = []

    def check(name, ok):
        results.append((name, ok))
        print(f"{'PASS' if ok else 'FAIL'}  {name}")
        return ok

    check("gateway starts (opening USB restarts it)", gw.wait_for(r"^GW READY baobid-gateway", 8) is not None)

    ready = set()
    end = time.time() + 30
    while time.time() < end and len(ready) < 2:
        for text in gw.poll():
            m = re.match(r"^GW TAG (\d) ready$", text)
            if m:
                ready.add(int(m.group(1)))
    for n in (1, 2):
        hello = any(re.match(rf"^GW HELLO {n} [0-9A-F:]{{17}}$", t) for _, t in gw.lines)
        check(f"TAG {n}: linked, HELLO checked, Dabao answering", n in ready and hello)
    gw.send("status")
    gw.wait_for(r"^GW STATUS ", 2)

    bids_before = sum(1 for _, t in gw.lines if re.match(r"^\d< BID ", t))
    for n in sorted(ready):
        rtts = []
        for i in range(10):
            t = time.time()
            gw.send(f"{n} PING", show=False)
            if gw.wait_for(rf"^{n}< PONG$", 2):
                rtts.append((time.time() - t) * 1000)
        if rtts:
            print(f"      TAG {n} PING -> PONG round trip: {min(rtts):.0f} / {sorted(rtts)[len(rtts) // 2]:.0f} / "
                  f"{max(rtts):.0f} ms (min / median / max), laptop -> USB -> Bluetooth -> TAG and back")
        check(f"TAG {n}: 10 of 10 PING -> PONG", len(rtts) == 10)

        ok = True
        for i in range(30):
            payload = f"{i} check-{i * 37}-{'x' * (i % 23)}"
            gw.send(f"{n} T {payload}", show=False)
            if not gw.wait_for(rf"^{n}< E T {re.escape(payload)}$", 2):
                ok = False
                break
        check(f"TAG {n}: 30 echo lines intact both ways (up to 50 bytes, split over Bluetooth)", ok)

        gw.send(f"{n} LOT 42 500 50 Gateway link test lot with a long title")
        check(f"TAG {n}: LOT reaches the Dabao", gw.wait_for(rf"^{n}< ST open lot=42 price=500 lead=0$", 3) is not None)
        gw.send(f"{n} lockdown")
        gw.send(f"{n} PING")
        check(f"TAG {n}: refused word not forwarded, link still fine", gw.wait_for(rf"^{n}< PONG$", 2) is not None)
        gw.send(f"{n} IDLE")
        check(f"TAG {n}: IDLE reaches the Dabao", gw.wait_for(rf"^{n}< ST idle", 3) is not None)

    if len(ready) == 2:
        gw.send("* PING")
        got = set()
        end = time.time() + 2
        while time.time() < end and len(got) < 2:
            for text in gw.poll():
                m = re.match(r"^(\d)< PONG$", text)
                if m:
                    got.add(int(m.group(1)))
        check("both TAGs answer one '* PING'", got == {1, 2})

    gw.poll()
    bids_after = sum(1 for _, t in gw.lines if re.match(r"^\d< BID ", t))
    check("no BID without a button press", bids_after == bids_before)
    gw.send("status")
    gw.wait_for(r"^GW STATUS ", 2)

    failed = [n for n, ok in results if not ok]
    print()
    print("GATEWAY LINK TEST " + ("PASS" if not failed else f"FAIL ({len(failed)} of {len(results)})"))
    return 0 if not failed else 1


def watch(gw, seconds):
    end = time.time() + seconds
    while time.time() < end:
        gw.poll()
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("mode", nargs="?", default="test", choices=["test", "watch"])
    ap.add_argument("--port", default="/dev/cu.usbserial-10")
    ap.add_argument("--seconds", type=int, default=60)
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()
    gw = Gateway(args.port, args.verbose)
    if args.mode == "watch":
        sys.exit(watch(gw, args.seconds))
    sys.exit(linktest(gw))


if __name__ == "__main__":
    main()
