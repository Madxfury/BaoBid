"""A claim from a TAG's page works after a lot: no hardware, no network.

  python tools/claim_after_lot_test.py

Tapping a TAG's NFC sticker opens its page, and a claim (or release) made there
goes laptop -> gateway -> TAG. The TAG takes a claim only on its waiting screen;
anywhere else it answers "ERR claim busy". After a lot the gateway leaves the
result (WON / LOST) on every TAG until the next lot, so a claim made between
lots used to be refused, and the BID press meant to sign it became a bid on the
closed lot. A stand-in gateway and TAG, which answer as the firmware does,
check that the laptop now:

  - clears the screens first, so a claim after a sold lot reaches the TAG;
  - holds a claim while a lot is open, and tells the page why;
  - tells the page why a claim waits when its TAG is not linked;
  - sends a claim straight on when the TAG already shows its waiting screen.
"""
import os, re, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import auctioneer as A  # noqa: E402


class FakeGateway:
    """Gateway lot phase and TAG screens, as baobid_gateway.ino and tag/dabao/main.c keep them."""

    def __init__(self, phase="sold", screen="won", linked=True):
        self.phase, self.lot = phase, 28
        self.screen = {1: screen, 2: "lost" if screen == "won" else screen}
        self.lines, self.out, self.sent = [], [], []
        self.connected = True
        self._emit(f"GW TAG 1 {'ready' if linked else 'searching'}")
        self._emit("GW TAG 2 ready")
        for n in (1, 2):
            self._emit(f"{n}< ST {self.screen[n]} lot={self.lot} price=1200 lead=0")

    def _emit(self, text):
        self.lines.append((0, text))
        self.out.append(text)

    def send(self, line, show=True):
        self.sent.append(line)
        if line == "idle":
            if self.phase == "open":
                self._emit(f"GW ERR lot {self.lot} is open: close or cancel it")
                return
            self.phase = "none"
            self._emit(f"GW IDLE {self.lot}")
            for n in (1, 2):
                if self.screen[n] != "idle":
                    self.screen[n] = "idle"
                    self._emit(f"{n}< ST idle lot={self.lot} price=0 lead=0")
            return
        m = re.match(r"^(\d) (ADDR|CLAIM)\b(.*)$", line)
        if not m:
            return
        n, cmd = int(m.group(1)), m.group(2)
        if cmd == "ADDR":
            self._emit(f"{n}< ADDR 0x{'ab' * 20} claim=5")
        elif self.screen[n] != "idle":
            self._emit(f"{n}< ERR claim busy")
        else:
            nonce = m.group(3).split()[0]
            self._emit(f"{n}< CLAIMNO {nonce} timeout")   # reached the TAG; nobody pressed BID

    def poll(self):
        new, self.out = self.out, []
        return new

    def wait_for(self, pattern, timeout=4.0):
        rx = re.compile(pattern)
        for text in self.poll():
            m = rx.search(text)
            if m:
                return m
        return None

    def tag_state(self, tag):
        for _, text in reversed(self.lines):
            m = re.match(rf"^GW TAG {tag} (\w+)$", text)
            if m:
                return m.group(1)
        return None


class FakeRelay:
    def __init__(self, req):
        self.req, self.reports = req, []

    def pending(self):
        req, self.req = self.req, None
        return ([req] if req else []), None

    def report(self, req, status, detail=None, claim=None, nonce=None):
        self.reports.append((status, detail))


def run(gw, name="Asha"):
    A._held.clear()
    relay = FakeRelay({"tag": 1, "id": 7, "name": name, "limit": 10000})
    A.relay_once(gw, relay, pay=False)
    return relay.reports


failures = 0


def check(what, ok, detail=""):
    global failures
    print(("PASS " if ok else "FAIL ") + what + ("" if ok else f": {detail}"))
    failures += 0 if ok else 1


# 1. after a sold lot: the screens are cleared, then the claim reaches the TAG
gw = FakeGateway(phase="sold", screen="won")
reports = run(gw)
check("the gateway is asked to clear the screens first", gw.sent and gw.sent[0] == "idle", gw.sent)
check("the claim is sent after that", any(s.startswith("1 CLAIM ") for s in gw.sent), gw.sent)
check("the TAG does not answer busy", not any("busy" in t for _, t in gw.lines), [t for _, t in gw.lines][-4:])
check("the page hears it reached the TAG", reports and reports[0][0] == "sent", reports)

# 2. a release after a sold lot goes the same way
gw = FakeGateway(phase="sold", screen="lost")
reports = run(gw, name="")
check("a release after a lot reaches the TAG too", any(s.startswith("1 CLAIM ") and s.endswith(" -") for s in gw.sent)
      and not any("busy" in t for _, t in gw.lines), gw.sent)

# 3. while a lot is open: nothing is sent to the TAG, and the page is told why
gw = FakeGateway(phase="open", screen="open")
reports = run(gw)
check("no claim is sent during an open lot", not any(s.startswith("1 CLAIM ") for s in gw.sent), gw.sent)
check("the page hears a lot is under the hammer", reports == [("busy", "a lot is under the hammer: try again when it ends")],
      reports)

# 4. the TAG is not linked: the claim waits, and the page says why
gw = FakeGateway(linked=False)
reports = run(gw)
check("a claim for an unlinked TAG waits", not gw.sent, gw.sent)
check("the page is told the TAG is not linked", reports and reports[0][0] == "waiting" and "TAG 1" in (reports[0][1] or ""),
      reports)

# 5. already on the waiting screen: straight on (the gateway still hears "idle", so its view agrees)
gw = FakeGateway(phase="none", screen="idle")
reports = run(gw)
check("a TAG already waiting gets the claim", any(s.startswith("1 CLAIM ") for s in gw.sent) and reports[0][0] == "sent",
      (gw.sent, reports))

print(f"\n{'all passed' if not failures else f'{failures} failed'}")
sys.exit(1 if failures else 0)
