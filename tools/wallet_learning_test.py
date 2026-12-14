"""How the console learns each TAG's wallet, with a stand-in gateway: no hardware.

  python tools/wallet_learning_test.py

A TAG that misses one ADDR question (say its Bluetooth link dropped just then)
must be asked again later. Before, the console asked once and then never again,
so a SOLD lot that TAG won could not be settled on chain.
"""
import os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import auctioneer as A  # noqa: E402

WALLET = "0xAF5feA571e53d2C3406d5357A6dA1bc441100289"


class FakeGateway:
    """Answers "<n> ADDR", but only after leaving the first misses[n] questions unanswered."""

    def __init__(self, misses):
        self.misses = dict(misses)
        self.asked = {1: 0, 2: 0}
        self.pending = None

    def tag_state(self, n):
        return "ready"

    def send(self, line, show=True):
        n = int(line.split()[0])
        self.asked[n] += 1
        self.pending = n if self.asked[n] > self.misses.get(n, 0) else None

    def wait_for(self, pattern, timeout=4.0):
        import re
        if self.pending is None:
            return None
        return re.match(pattern, f"{self.pending}< ADDR {WALLET} new=0")


failures = 0


def check(name, ok, detail=""):
    global failures
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok else f"  ({detail})"))
    failures += not ok


def reset(now):
    A.WALLETS.clear()
    A.WALLET_RETRY.clear()
    A._now = lambda: now[0]


now = [1000.0]
reset(now)
gw = FakeGateway({2: 1})             # TAG 2 misses the first question
A.learn_wallets(gw)
check("a TAG that answers is learned at once", A.WALLETS.get(1) == WALLET, A.WALLETS)
check("a TAG that missed is not learned yet", 2 not in A.WALLETS, A.WALLETS)
A.learn_wallets(gw)
check("... and is not asked again straight away", gw.asked[2] == 1, gw.asked)
now[0] += A.WALLET_RETRY_S + 1
A.learn_wallets(gw)
check("... but is asked again after the retry interval, and learned", A.WALLETS.get(2) == WALLET, (gw.asked, A.WALLETS))

reset(now)
gw = FakeGateway({1: 3, 2: 3})       # neither answers for a while
for _ in range(3):
    A.learn_wallets(gw)
    now[0] += A.WALLET_RETRY_S + 1
check("a TAG keeps being asked while it does not answer", gw.asked[1] == 3 and gw.asked[2] == 3, gw.asked)
A.learn_wallets(gw)
check("... and is learned when it finally answers", A.WALLETS.get(1) == WALLET and A.WALLETS.get(2) == WALLET, A.WALLETS)

print(f"\n{'all passed' if not failures else f'{failures} failed'}")
sys.exit(1 if failures else 0)
