#!/usr/bin/env python3
"""Rehearse a live auction on the website without the hardware.

Stands in for the auctioneer's laptop, the gateway and the TAGs: it feeds the
website's live screen the same lines tools/auctioneer.py passes on, and opens
the lots you start from the admin dashboard. Bids come from a made-up TAG 1
and TAG 2; nothing is signed and nothing goes to Sepolia.

Only for a local site under `next dev` (it signs in with "Bearer dev"):

  python3 live_sim.py                         wait for lots started from http://localhost:3000/admin
  python3 live_sim.py --site http://localhost:3107
  python3 live_sim.py --now "Brass lamp" --seconds 40   run one lot straight away
  python3 live_sim.py --tags 24               a room with 24 TAGs (the real gateway has 2 today)
  python3 live_sim.py --seed-demo --photos DIR   fill the dashboard's auction history with a few
                                         sold lots (photos guitar.jpg, painting.jpg, coin.jpg
                                         from DIR when present: free Wikimedia Commons photos,
                                         not kept in the repo), then wait for lots as usual

Standard library only. Stop it with Ctrl-C.
"""

import argparse
import base64
import http.cookiejar
import json
import os
import subprocess
import tempfile
import random
import re
import sys
import time
import urllib.error
import urllib.request


class Site:
    def __init__(self, base):
        if not re.match(r"https?://(localhost|127\.0\.0\.1)(:\d+)?$", base.rstrip("/")):
            sys.exit("live_sim.py only talks to a local site (http://localhost:<port>).")
        self.base = base.rstrip("/")
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def call(self, method, path, body=None, tries=8):
        """One request, retried for a while when the site hiccups (a dev server
        recompiling after an edit answers 500 or drops the connection for a few
        seconds), so the simulated gateway never dies on one bad answer."""
        for attempt in range(tries):
            req = urllib.request.Request(self.base + path, method=method,
                                         data=json.dumps(body).encode() if body is not None else None,
                                         headers={"Authorization": "Bearer dev", "Content-Type": "application/json"})
            try:
                with self.opener.open(req, timeout=15) as res:
                    return json.loads(res.read())
            except urllib.error.HTTPError as e:
                if e.code < 500 or attempt == tries - 1:
                    raise
                err = f"HTTP {e.code}"
            except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
                if attempt == tries - 1:
                    raise
                err = str(getattr(e, "reason", e))
            print(f"{time.strftime('%H:%M:%S')}  site said {err} on {path}, retrying")
            time.sleep(min(1 + attempt, 4))

    def push_at(self, lines):
        """Lines that happened earlier: [(unix ms, text)]."""
        now = int(time.time() * 1000)
        self.call("POST", "/api/live", {"sentMs": now, "lines": [{"atMs": at, "text": t} for at, t in lines]})

    def push(self, *lines):
        now = int(time.time() * 1000)
        self.call("POST", "/api/live", {"sentMs": now, "lines": [{"atMs": now, "text": t} for t in lines]})
        for t in lines:
            print(f"{time.strftime('%H:%M:%S')}  {t}")


def run_lot(site, lot, title, price, step, seconds, tags, item_id=None):
    site.push(f"GW LOT {lot} open price={price} step={step} secs={seconds} title={title}")
    if item_id:
        site.push(f"LINK {lot} {item_id}")
    leader, end = 0, time.time() + seconds
    next_bid = time.time() + random.uniform(1.5, 3)
    last_left = None
    while time.time() < end:
        left = int(end - time.time() + 0.999)
        if left != last_left and (left % 10 == 0 or left <= 5):
            site.push(f"GW LEFT {lot} {left}")
            last_left = left
        if time.time() >= next_bid:
            tag = random.choice([n for n in range(1, tags + 1) if n != leader])
            amount = price + step
            if random.random() < 0.12 and leader:
                # a late press: the other TAG already raised
                site.push(f"GW BID {lot} {leader} {price} NAK leading {price}")
            else:
                price, leader = amount, tag
                site.push(f"GW BID {lot} {tag} {amount} ACK", f"GW PRICE {lot} {price} leader={tag}")
            # quicker bidding as the clock runs down
            left = end - time.time()
            next_bid = time.time() + (random.uniform(0.6, 1.8) if left < 10 else random.uniform(1.5, 4.5))
        time.sleep(0.1)
    if not leader:
        site.push(f"GW CLOSE {lot} UNSOLD {price}")
        return
    site.push(f"GW CLOSE {lot} SOLD {leader} {price}")
    time.sleep(1.5)
    site.push(f"NOTE hammer: lot {lot} closed on chain (simulated, nothing sent)")
    time.sleep(2)
    site.push(f"NOTE TAG {leader}: press BID to pay {price / 1e6} ETH (300 s)")
    time.sleep(4)
    site.push(f"NOTE PAID: TAG {leader}, {price / 1e6} ETH (simulated)")


DEMO = [
    # (photo file, title, description, opening price, step, hammer price, winning TAG)
    ("guitar.jpg", "Fender '52 Telecaster, butterscotch", "Ash body in butterscotch blonde, one-piece maple neck, black pickguard.",
     5000, 500, 9500, 7),
    ("coin.jpg", "1862 Victoria One Rupee, silver", "British India, struck at the Bombay mint. 11.66 g of silver.", 1000, 100, 2300, 12),
    ("painting.jpg", "Constable, Windmills in a Landscape", "Oil on canvas, English, 19th century.", 8000, 500, 14500, 3),
]


def admin_password():
    if os.environ.get("ADMIN_PASSWORD"):
        return os.environ["ADMIN_PASSWORD"]
    env = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web", ".env.local")
    if os.path.exists(env):
        for line in open(env):
            if line.startswith("ADMIN_PASSWORD="):
                return line.split("=", 1)[1].strip()
    return "dev"


def photo_data_url(path):
    """A JPEG data URL under the site's limit, shrunk with macOS sips when needed."""
    with tempfile.TemporaryDirectory() as tmp:
        out = os.path.join(tmp, "p.jpg")
        try:
            subprocess.run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "80", "-Z", "1200", path, "--out", out],
                           check=True, capture_output=True)
            data = open(out, "rb").read()
        except (OSError, subprocess.CalledProcessError):
            data = open(path, "rb").read()
    return "data:image/jpeg;base64," + base64.b64encode(data).decode()


def seed_demo(site, photos, tags):
    """A few sold lots for the dashboard's auction history, run through the same lines a real auction sends."""
    site.call("POST", "/api/admin/session", {"password": admin_password()})
    have = {i["title"]: i for i in site.call("GET", "/api/admin/items")["items"]}
    here = os.path.dirname(os.path.abspath(__file__))
    t = int(time.time() * 1000) - len(DEMO) * 45 * 60_000
    lot = random.randint(40, 60)
    for photo, title, desc, price, step, hammer, winner in DEMO:
        lot += 1
        t += 45 * 60_000
        item = have.get(title)
        if not item:
            item = site.call("POST", "/api/admin/items", {"title": title, "description": desc, "startPrice": price,
                                                          "step": step, "seconds": 60})
        path = os.path.join(here, "..", "web", "public", "images", "tag-1.webp") if photo is None else \
            os.path.join(photos, photo) if photos else None
        if path and os.path.exists(path) and not item.get("image"):
            site.call("PUT", f"/api/admin/items/{item['id']}/image", {"dataUrl": photo_data_url(path)})
        if item.get("lot", {}).get("status") == "sold":
            print(f"already in the history: {title}")
            continue
        at = t
        lines = [(at, f"LINK {lot} {item['id']}"),
                 (at, f"GW LOT {lot} open price={price} step={step} secs=60 title={title}")]
        amount, leader = price, 0
        while amount + step < hammer:
            amount += step
            leader = random.choice([n for n in range(1, tags + 1) if n not in (leader, winner)])
            at += random.randint(1500, 4000)
            lines.append((at, f"GW BID {lot} {leader} {amount} ACK"))
        at += 2500
        lines += [(at, f"GW BID {lot} {winner} {hammer} ACK"), (at + 9000, f"GW CLOSE {lot} SOLD {winner} {hammer}"),
                  (at + 12000, f"NOTE hammer: lot {lot} closed on chain (simulated, nothing sent)"),
                  (at + 15000, f"NOTE TAG {winner}: press BID to pay {hammer / 1e6} ETH (300 s)"),
                  (at + 22000, f"NOTE PAID: TAG {winner}, {hammer / 1e6} ETH (simulated)")]
        site.push_at(lines)
        print(f"history: lot {lot} {title} sold to TAG {winner} for {hammer}")
    site.push(f"GW IDLE {lot}")


def next_lot_id(site):
    """One past the highest lot number the site has seen, so a new lot never
    reuses an old number (the live screen groups bids by lot number)."""
    try:
        live = site.call("GET", "/api/live")
        seen = [e.get("lot") or 0 for e in live.get("feed", [])]
        cur = (live.get("state") or {}).get("lot") or {}
        return max([cur.get("id") or 0, *seen, 899]) + 1
    except Exception:
        return random.randint(900, 990)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--site", default="http://localhost:3000")
    ap.add_argument("--now", metavar="TITLE", help="run one lot with this title straight away, then exit")
    ap.add_argument("--price", type=int, default=1000)
    ap.add_argument("--step", type=int, default=100)
    ap.add_argument("--seconds", type=int, default=45)
    ap.add_argument("--tags", type=int, default=2, help="how many TAGs are in the room (2 or more)")
    ap.add_argument("--seed-demo", action="store_true", help="add a few sold lots to the auction history first")
    ap.add_argument("--photos", help="--seed-demo: folder with guitar.jpg, painting.jpg, coin.jpg")
    args = ap.parse_args()
    site = Site(args.site)
    lot = next_lot_id(site)

    tags = max(2, args.tags)
    site.push("GW READY baobid-gateway sim mac=00:00:00:00:00:00 reset=sim last_lot=0",
              *[f"GW TAG {n} ready" for n in range(1, tags + 1)])
    if args.seed_demo:
        seed_demo(site, args.photos, tags)
    if args.now:
        run_lot(site, lot, args.now[:42], args.price, args.step, args.seconds, tags)
        site.push(f"GW IDLE {lot}")
        return

    print(f"Waiting for lots started from {site.base}/admin (Ctrl-C to stop)")
    last_beat = 0
    try:
        while True:
            try:
                req = site.call("GET", "/api/relay").get("open")
            except Exception as e:  # the site is down for longer: keep waiting, don't exit
                print(f"{time.strftime('%H:%M:%S')}  website not answering ({e}), trying again in 3 s")
                time.sleep(3)
                continue
            if req:
                site.call("POST", "/api/relay/open", {"id": req["id"], "status": "sent"})
                lot = max(lot + 1, next_lot_id(site))
                site.call("POST", "/api/relay/open", {"id": req["id"], "status": "open", "lot": lot})
                run_lot(site, lot, req["title"], req["startPrice"], req["step"], req["seconds"], tags, req["itemId"])
            elif time.time() - last_beat > 5:
                try:
                    site.call("POST", "/api/live", {"sentMs": int(time.time() * 1000), "lines": []})
                    last_beat = time.time()
                except Exception as e:
                    print(f"{time.strftime('%H:%M:%S')}  heartbeat failed ({e}), trying again")
            time.sleep(1)
    except KeyboardInterrupt:
        print()


if __name__ == "__main__":
    main()
