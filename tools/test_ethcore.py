#!/usr/bin/env python3
"""Checks the TAG's Ethereum code (tag/dabao/eth/ethcore.c) on the laptop.

The same C file that runs on the Dabao is compiled here with the host's C
compiler and its answers are compared with eth-account / eth-utils:
Keccak-256 (every length around the 136-byte block), the EIP-712 bid and claim digests,
addresses with EIP-55 checksums, the EIP-1559 payment transaction hash and
low-s normalisation. Ends with PASS or FAIL.

  tools/.venv/bin/python tools/test_ethcore.py
"""
import os, random, subprocess, sys, tempfile

from eth_account.messages import encode_typed_data
from eth_account.typed_transactions import TypedTransaction
from eth_utils import keccak, to_checksum_address

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ETH = os.path.join(ROOT, "tag", "dabao", "eth")
CONTRACT = "0x202CbE1bD1c40774D0aDddDeBD436EBd257048eb"
N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141

HARNESS = r"""
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "ethcore.h"
static int unhex(const char *h, uint8_t *o) { int n = 0; while (h[0] && h[1]) { sscanf(h, "%2hhx", &o[n++]); h += 2; } return n; }
static void put(const uint8_t *b, int n) { for (int i = 0; i < n; i++) printf("%02x", b[i]); printf("\n"); }
int main(void) {
    char cmd[16], arg[1200]; uint8_t buf[600], out[64]; char txt[43];
    while (scanf("%15s %1199s", cmd, arg) == 2) {
        if (!strcmp(cmd, "k")) { int n = strcmp(arg, "-") ? unhex(arg, buf) : 0; keccak256(buf, n, out); put(out, 32); }
        else if (!strcmp(cmd, "a")) { unhex(arg, buf); uint8_t a[20]; eth_address(buf, a); eth_address_text(a, txt); printf("%s\n", txt); }
        else if (!strcmp(cmd, "b")) { unsigned lot, amt; sscanf(arg, "%u,%u", &lot, &amt); eth_bid_digest(lot, amt, out); put(out, 32); }
        else if (!strcmp(cmd, "c")) {
            char name[64] = "";
            unsigned lim = 0, no = 0;
            char *c1 = strchr(arg, ',');
            *c1 = 0;
            if (strcmp(arg, "-")) strcpy(name, arg);
            sscanf(c1 + 1, "%u,%u", &lim, &no);
            eth_claim_digest(name, lim, no, out);
            put(out, 32);
        }
        else if (!strcmp(cmd, "p")) { unsigned long long no, tip, fee, gas; unsigned lot, amt;
            sscanf(arg, "%llu,%llu,%llu,%llu,%u,%u", &no, &tip, &fee, &gas, &lot, &amt);
            eth_pay_tx_digest(no, tip, fee, gas, lot, amt, out); put(out, 32); }
        else if (!strcmp(cmd, "d")) { unsigned lot; sscanf(arg, "%u", &lot); eth_calldata_digest(lot, out); put(out, 32); }
        else if (!strcmp(cmd, "s")) { unhex(arg, buf); int f = eth_low_s(buf); printf("%d ", f); put(buf, 64); }
        fflush(stdout);
    }
    return 0;
}
"""


def bid_digest(lot, amount):
    m = encode_typed_data(full_message={
        "types": {"EIP712Domain": [{"name": "name", "type": "string"}, {"name": "version", "type": "string"},
                                   {"name": "chainId", "type": "uint256"}, {"name": "verifyingContract", "type": "address"}],
                  "Bid": [{"name": "lotId", "type": "uint256"}, {"name": "amountWei", "type": "uint256"}]},
        "primaryType": "Bid",
        "domain": {"name": "BaoBid", "version": "1", "chainId": 11155111, "verifyingContract": CONTRACT},
        "message": {"lotId": lot, "amountWei": amount * 10**12}})
    return keccak(b"\x19" + m.version + m.header + m.body).hex()


def claim_digest(name, limit, nonce):
    m = encode_typed_data(full_message={
        "types": {"EIP712Domain": [{"name": "name", "type": "string"}, {"name": "version", "type": "string"},
                                   {"name": "chainId", "type": "uint256"}, {"name": "verifyingContract", "type": "address"}],
                  "Claim": [{"name": "name", "type": "string"}, {"name": "limitWei", "type": "uint256"},
                            {"name": "nonce", "type": "uint256"}]},
        "primaryType": "Claim",
        "domain": {"name": "BaoBid", "version": "1", "chainId": 11155111, "verifyingContract": CONTRACT},
        "message": {"name": name, "limitWei": limit * 10**12, "nonce": nonce}})
    return keccak(b"\x19" + m.version + m.header + m.body).hex()


def pay_digest(nonce, tip, fee, gas, lot, amount):
    tx = {"type": 2, "chainId": 11155111, "nonce": nonce, "maxPriorityFeePerGas": tip, "maxFeePerGas": fee,
          "gas": gas, "to": CONTRACT, "value": amount * 10**12,
          "data": bytes.fromhex("c290d691") + lot.to_bytes(32, "big"), "accessList": []}
    return TypedTransaction.from_dict(tx).hash().hex()


def main():
    rnd = random.Random(1234)
    with tempfile.TemporaryDirectory() as d:
        src, exe = os.path.join(d, "harness.c"), os.path.join(d, "harness")
        open(src, "w").write(HARNESS)
        cc = os.environ.get("CC", "cc")
        subprocess.run([cc, "-std=c99", "-Wall", "-Wextra", "-Werror", "-O1", "-I", ETH, "-o", exe, src,
                        os.path.join(ETH, "ethcore.c")], check=True)
        cases = []   # (name, command, expected)

        for n in list(range(0, 300)) + [rnd.randrange(300, 590) for _ in range(20)]:
            data = bytes(rnd.getrandbits(8) for _ in range(n))
            cases.append((f"keccak256 of {n} bytes", f"k {data.hex() or '-'}", keccak(data).hex()))
        for _ in range(100):
            pub = bytes(rnd.getrandbits(8) for _ in range(64))
            cases.append(("address + EIP-55", f"a {pub.hex()}", to_checksum_address(keccak(pub)[12:])))
        for lot, amt in [(0, 0), (1, 1), (7, 6300), (4294967295, 1000000000)] + \
                        [(rnd.getrandbits(32), rnd.randrange(1, 10**9)) for _ in range(50)]:
            cases.append((f"EIP-712 bid digest lot={lot} amount={amt}", f"b {lot},{amt}", bid_digest(lot, amt)))
        names = ["", "Sanskar", "A", "Dana_99", "x.y-z", "ABCDEFGHIJKL"] + \
                ["".join(rnd.choice("abcXYZ019._-") for _ in range(rnd.randrange(1, 13))) for _ in range(30)]
        for name in names:
            lim, no = rnd.randrange(0, 50001), rnd.getrandbits(32)
            cases.append((f"EIP-712 claim digest name={name!r} limit={lim}", f"c {name or '-'},{lim},{no}",
                          claim_digest(name, lim, no)))
        for v in [(0, 0, 1, 21000, 0, 1), (127, 1, 128, 55, 1, 1), (2**48 - 1, 200 * 10**9, 200 * 10**9, 400000, 4294967295, 50000)] + \
                 [(rnd.randrange(0, 10**6), rnd.randrange(0, 10**10), rnd.randrange(10**8, 2 * 10**11),
                   rnd.randrange(21000, 400001), rnd.getrandbits(32), rnd.randrange(1, 50001)) for _ in range(50)]:
            cases.append((f"EIP-1559 pay tx hash {v}", "p " + ",".join(map(str, v)), pay_digest(*v)))
        sel = keccak(b"pay(uint256)")[:4]
        for lot in [0, 1, 7, 4294967295] + [rnd.getrandbits(32) for _ in range(20)]:
            cd = sel + lot.to_bytes(32, "big")                     # ERC-8213: keccak256(uint256(len) || calldata)
            cases.append((f"ERC-8213 calldata digest of pay({lot})", f"d {lot}",
                          keccak(len(cd).to_bytes(32, "big") + cd).hex()))
        for s in [N // 2, N // 2 + 1, N - 1, 1] + [rnd.randrange(1, N) for _ in range(50)]:
            r = rnd.getrandbits(256)
            low = s if s <= N // 2 else N - s
            want = f"{int(s != low)} " + r.to_bytes(32, "big").hex() + low.to_bytes(32, "big").hex()
            cases.append((f"low s for s={hex(s)[:12]}...", "s " + r.to_bytes(32, "big").hex() + s.to_bytes(32, "big").hex(), want))

        out = subprocess.run([exe], input="\n".join(c for _, c, _ in cases) + "\n",
                             capture_output=True, text=True, check=True).stdout.splitlines()
    bad = [(name, want, got) for (name, _, want), got in zip(cases, out) if want != got]
    if len(out) != len(cases):
        bad.append(("answer count", len(cases), len(out)))
    for name, want, got in bad[:10]:
        print(f"FAIL  {name}\n      want {want}\n      got  {got}")
    print(f"{'PASS' if not bad else 'FAIL'}  {len(cases) - len(bad)}/{len(cases)} checks of tag/dabao/eth/ethcore.c against eth-account")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
