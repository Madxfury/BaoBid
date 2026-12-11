#!/usr/bin/env python3
"""Check a TAG's Ethereum wallet over its XIAO's USB port (no gateway needed).

  1. asks the Dabao for its address (ADDR) and checks the format;
  2. opens a test lot; press BID on the TAG when asked;
  3. checks the BID signature: the EIP-712 digest of Bid(lotId, amountWei)
     must recover to the TAG's address, with low s.

  tools/.venv/bin/python tools/wallet_check.py --port /dev/cu.usbmodem101
"""
import argparse, re, sys, time

import serial
from eth_account import Account
from eth_account.messages import encode_typed_data
from eth_utils import is_checksum_address

CHAIN_ID = 11155111
CONTRACT = "0x202CbE1bD1c40774D0aDddDeBD436EBd257048eb"
UNIT_WEI = 10**12
HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0


def bid_message(lot, amount):
    return encode_typed_data(full_message={
        "types": {
            "EIP712Domain": [{"name": "name", "type": "string"}, {"name": "version", "type": "string"},
                             {"name": "chainId", "type": "uint256"}, {"name": "verifyingContract", "type": "address"}],
            "Bid": [{"name": "lotId", "type": "uint256"}, {"name": "amountWei", "type": "uint256"}],
        },
        "primaryType": "Bid",
        "domain": {"name": "BaoBid", "version": "1", "chainId": CHAIN_ID, "verifyingContract": CONTRACT},
        "message": {"lotId": lot, "amountWei": amount * UNIT_WEI},
    })


def recover(lot, amount, sig_hex):
    """Address that signed (lot, amount), trying both recovery ids; None if s is high."""
    sig = bytes.fromhex(sig_hex)
    r, s = int.from_bytes(sig[:32], "big"), int.from_bytes(sig[32:], "big")
    if s > HALF_N:
        return None, "high s"
    msg = bid_message(lot, amount)
    return [Account.recover_message(msg, vrs=(v, r, s)) for v in (27, 28)], "ok"


class Link:
    def __init__(self, port):
        self.ser = serial.Serial(port, 115200, timeout=0.05)
        self.buf = b""

    def send(self, line):
        self.ser.write((line + "\n").encode())

    def lines(self):
        self.buf += self.ser.read(4096)
        while b"\n" in self.buf:
            raw, self.buf = self.buf.split(b"\n", 1)
            t = raw.decode(errors="replace").strip()
            if t:
                yield t

    def wait(self, pattern, timeout):
        rx, end = re.compile(pattern), time.time() + timeout
        while time.time() < end:
            for t in self.lines():
                if not t.startswith(("D> HB", "D> IOX", "D> RUN")):
                    print("   ", t)
                m = rx.search(t)
                if m:
                    return m
        return None


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", default="/dev/cu.usbmodem101")
    ap.add_argument("--press-seconds", type=int, default=120)
    a = ap.parse_args()
    link = Link(a.port)
    ok = True

    def check(name, good):
        nonlocal ok
        ok &= bool(good)
        print(("PASS  " if good else "FAIL  ") + name)

    time.sleep(0.5)
    link.send("ADDR")
    m = link.wait(r"^D> ADDR (0x[0-9a-fA-F]{40}) new=(\d) sign=(\d+) cap=(\d+)", 5)
    check("TAG reports its wallet address", m)
    if not m:
        return 1
    addr, sign_ms, cap = m.group(1), int(m.group(3)), int(m.group(4))
    check(f"address is EIP-55 checksummed: {addr}", is_checksum_address(addr))
    print(f"      one signature takes {sign_ms} ms on the chip; spend cap {cap} units = {cap / 1e6} ETH")

    lot, price, step = 990001, 1000, 100
    link.send("IDLE")
    time.sleep(0.3)
    link.send(f"LOT {lot} {price} {step} Wallet check")
    link.send(f"LEFT {lot} {a.press_seconds}")
    print(f"\n>>> Press BID on the TAG once (within {a.press_seconds} s). The screen should say BID = 1100 = 0.0011 ETH.\n")
    m = link.wait(r"^D> BID (\d+) (\d+) (\d+) ([0-9a-f]{128})$", a.press_seconds)
    check("BID line carries a 64-byte signature", m)
    if m:
        b_lot, amount = int(m.group(1)), int(m.group(2))
        check("BID is for the lot and the price + step on screen", (b_lot, amount) == (lot, price + step))
        who, why = recover(b_lot, amount, m.group(4))
        check("signature has low s (EIP-2)", why == "ok")
        check("signature recovers to the TAG's address", who and addr in who)
        wrong, _ = recover(b_lot, amount + step, m.group(4))
        check("the same signature does not fit another amount", wrong and addr not in wrong)
        link.send(f"ACK {lot} {amount}")
    link.send(f"CLOSE {lot} LOST {price + step}")
    time.sleep(0.5)
    link.send("IDLE")
    print("\n" + ("ALL PASS" if ok else "SOME CHECKS FAILED") + f"   TAG wallet: {addr}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
