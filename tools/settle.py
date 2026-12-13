#!/usr/bin/env python3
"""BaoBid settlement on Sepolia: the hammer on chain, then the winning TAG pays.

Used by auctioneer.py after each SOLD lot, and on its own as `paytest`,
which runs one whole lot against ONE TAG over its XIAO's USB port (no
gateway): press BID once to win, then once more to pay.

  tools/.venv/bin/python tools/settle.py paytest --port /dev/cu.usbmodem101

Steps for a sold lot:
  1. closeLot(lotId, amountWei, bidSig, title), sent by the operator (the
     deployer wallet on this laptop), with the winner's own signed bid;
  2. PAY <lot> <amount> <nonce> <gas> <maxFee> <tip> to the TAG, which
     asks for a BID press;
  3. the TAG answers PAYTX <lot> <nonce> <sig>: the laptop rebuilds the
     same EIP-1559 transaction, checks that it recovers to the TAG's
     wallet, and broadcasts it. The TAG's key never leaves the chip;
  4. PAID <lot> ok|fail back to the TAG.
"""
import argparse, json, os, re, sys, time

from eth_account import Account
from eth_account.messages import encode_typed_data
from eth_account.typed_transactions import TypedTransaction
from web3 import Web3
from web3.exceptions import ContractLogicError

from chain import CHAIN_ID, ETHERSCAN, KEYFILE, PINNED, RPC
from contract_build import build

UNIT_WEI = 10**12
PAY_GAS = 90000                   # payForLot uses about 57,300 gas; the TAG accepts up to 400,000
PAY_MAX_GAS_COST = 4 * 10**15     # the TAG refuses gas x fee above 0.004 ETH


def bid_message(lot, amount):
    return encode_typed_data(full_message={
        "types": {"EIP712Domain": [{"name": "name", "type": "string"}, {"name": "version", "type": "string"},
                                   {"name": "chainId", "type": "uint256"}, {"name": "verifyingContract", "type": "address"}],
                  "Bid": [{"name": "lotId", "type": "uint256"}, {"name": "amountWei", "type": "uint256"}]},
        "primaryType": "Bid",
        "domain": {"name": "BaoBid", "version": "1", "chainId": CHAIN_ID, "verifyingContract": PINNED},
        "message": {"lotId": lot, "amountWei": amount * UNIT_WEI}})


def bid_sig65(lot, amount, sig_hex, wallet):
    """r || s from the chip, plus the v that recovers to `wallet` (None if neither does)."""
    sig = bytes.fromhex(sig_hex)
    r, s = int.from_bytes(sig[:32], "big"), int.from_bytes(sig[32:], "big")
    for v in (27, 28):
        if Account.recover_message(bid_message(lot, amount), vrs=(v, r, s)) == wallet:
            return sig + bytes([v])
    return None


def claim_message(name, limit, nonce):
    """EIP-712 Claim the TAG signs when someone claims it (name "" = released)."""
    return encode_typed_data(full_message={
        "types": {"EIP712Domain": [{"name": "name", "type": "string"}, {"name": "version", "type": "string"},
                                   {"name": "chainId", "type": "uint256"}, {"name": "verifyingContract", "type": "address"}],
                  "Claim": [{"name": "name", "type": "string"}, {"name": "limitWei", "type": "uint256"},
                            {"name": "nonce", "type": "uint256"}]},
        "primaryType": "Claim",
        "domain": {"name": "BaoBid", "version": "1", "chainId": CHAIN_ID, "verifyingContract": PINNED},
        "message": {"name": name, "limitWei": limit * UNIT_WEI, "nonce": nonce}})


def claim_digest(name, limit, nonce):
    """The EIP-712 Digest of a claim, 0x + 64 hex: what the TAG shows before the press (ERC-8213)."""
    m = claim_message(name, limit, nonce)
    return "0x" + Web3.keccak(b"\x19" + m.version + m.header + m.body).hex().removeprefix("0x")


def calldata_digest(lot):
    """ERC-8213 Calldata Digest of pay(lot): keccak256(uint256(len) || calldata). The TAG shows it before PAY."""
    data = bytes.fromhex("c290d691") + lot.to_bytes(32, "big")
    return "0x" + Web3.keccak(len(data).to_bytes(32, "big") + data).hex().removeprefix("0x")


def claim_signer(name, limit, nonce, sig_hex):
    """The two addresses r || s can recover to for this claim (v = 27, 28)."""
    sig = bytes.fromhex(sig_hex)
    r, s = int.from_bytes(sig[:32], "big"), int.from_bytes(sig[32:], "big")
    return [Account.recover_message(claim_message(name, limit, nonce), vrs=(v, r, s)) for v in (27, 28)]


def pay_tx(lot, amount, nonce, gas, fee, tip):
    return {"type": 2, "chainId": CHAIN_ID, "nonce": nonce, "maxPriorityFeePerGas": tip, "maxFeePerGas": fee,
            "gas": gas, "to": PINNED, "value": amount * UNIT_WEI,
            "data": bytes.fromhex("c290d691") + lot.to_bytes(32, "big"), "accessList": []}


def signed_raw(tx, sig_hex, wallet):
    """The raw signed transaction from the chip's r || s, with the y parity that recovers to `wallet`."""
    sig = bytes.fromhex(sig_hex)
    r, s = int.from_bytes(sig[:32], "big"), int.from_bytes(sig[32:], "big")
    t = TypedTransaction.from_dict(tx)
    h = t.hash()
    for y in (0, 1):
        if Account._recover_hash(h, vrs=(y, r, s)) == wallet:
            return t.encode_transaction((y, r, s)) if hasattr(t, "encode_transaction") else \
                TypedTransaction.from_dict({**tx, "v": y, "r": r, "s": s}).encode()
    return None


class Settler:
    def __init__(self, log=print):
        self.w3 = Web3(Web3.HTTPProvider(RPC, request_kwargs={"timeout": 30}))
        self.op = Account.from_key(json.load(open(KEYFILE))["key"])
        abi, _, _ = build()
        self.c = self.w3.eth.contract(address=PINNED, abi=abi)
        self.log = log

    def tag_wallet(self, n):
        """Registered wallet of TAG n, from the contract's TagRegistered events."""
        evs = self.c.events.TagRegistered().get_logs(from_block=0, argument_filters={"tag": n})
        return evs[-1]["args"]["wallet"] if evs else None

    def _fresh(self, fn, what, seconds=30):
        """fn(), retried while the chain looks older than it is.

        A public RPC endpoint spreads calls over several nodes, and one of them
        can still be a block behind the transaction we just waited for. A gas
        estimate there reverts (NoSuchLot right after the hammer, NotWinner
        right after a runner-up offer), so retry for a while before giving up.
        """
        end = time.time() + seconds
        while True:
            try:
                return fn()
            except ContractLogicError as e:
                if time.time() > end:
                    raise
                self.log(f"{what}: RPC node not caught up yet ({e.__class__.__name__}), retrying")
                time.sleep(3)

    def _send_op(self, fn, what, wait=True):
        w3 = self.w3
        base = w3.eth.get_block("latest")["baseFeePerGas"]
        tx = self._fresh(lambda: fn.build_transaction({
            "from": self.op.address, "nonce": w3.eth.get_transaction_count(self.op.address, "pending"),
            "maxPriorityFeePerGas": w3.to_wei(1.5, "gwei"), "maxFeePerGas": 2 * base + w3.to_wei(1.5, "gwei"),
            "chainId": CHAIN_ID}), what)
        h = w3.eth.send_raw_transaction(Account.sign_transaction(tx, self.op.key).raw_transaction)
        self.log(f"{what}: {ETHERSCAN}/tx/0x{h.hex().removeprefix('0x')}")
        if not wait:
            return h
        rc = w3.eth.wait_for_transaction_receipt(h, timeout=300)
        if rc["status"] != 1:
            raise RuntimeError(f"{what} reverted")
        return rc

    def hammer(self, lot, amount, sig_hex, wallet, title):
        sig = bid_sig65(lot, amount, sig_hex, wallet)
        if sig is None:
            raise RuntimeError("the winning bid's signature is not from the winner's wallet")
        if self.c.functions.lots(lot).call()[1] != 0:
            raise RuntimeError(f"lot {lot} is already closed on chain")
        self._send_op(self.c.functions.closeLot(lot, amount * UNIT_WEI, sig, title[:64]), f"hammer: lot {lot} closed on chain")

    def hammer_send(self, lot, amount, sig_hex, wallet, title):
        """closeLot sent, not waited for: the TAG can be asked to pay while it is mined."""
        sig = bid_sig65(lot, amount, sig_hex, wallet)
        if sig is None:
            raise RuntimeError("the winning bid's signature is not from the winner's wallet")
        if self.c.functions.lots(lot).call()[1] != 0:
            raise RuntimeError(f"lot {lot} is already closed on chain")
        return self._send_op(self.c.functions.closeLot(lot, amount * UNIT_WEI, sig, title[:64]),
                             f"hammer: lot {lot} sent to Sepolia", wait=False)

    def mined(self, h):
        """None while the transaction is pending, else True (it went through) or False (reverted)."""
        try:
            rc = self.w3.eth.get_transaction_receipt(h)
        except Exception:
            return None
        return rc["status"] == 1

    def wait_mined(self, h, timeout=180):
        return self.w3.eth.wait_for_transaction_receipt(h, timeout=timeout)["status"] == 1

    def pay_quote(self, wallet, amount):
        """Nonce, gas and fees for the TAG's payment, worked out without a gas estimate
        (which only works once the hammer is mined), and the wallet's balance."""
        w3 = self.w3
        nonce = w3.eth.get_transaction_count(wallet, "pending")
        tip = w3.to_wei(1.5, "gwei")
        fee = min(2 * w3.eth.get_block("latest")["baseFeePerGas"] + tip, PAY_MAX_GAS_COST // PAY_GAS)
        tip = min(tip, fee)
        return nonce, PAY_GAS, fee, tip, w3.eth.get_balance(wallet)

    def balance(self, wallet):
        return self.w3.eth.get_balance(wallet)

    def offer_runner_up(self, lot, amount, sig_hex, wallet):
        sig = bid_sig65(lot, amount, sig_hex, wallet)
        if sig is None:
            raise RuntimeError("the runner-up's signature is not from its wallet")
        # wait until the chain's clock has passed the pay deadline
        pay_by = self.c.functions.lots(lot).call()[3]
        while self.w3.eth.get_block("latest")["timestamp"] <= pay_by:
            time.sleep(3)
        self._send_op(self.c.functions.offerToRunnerUp(lot, amount * UNIT_WEI, sig), f"lot {lot} offered to the runner-up")

    def pay_window(self):
        return self.c.functions.payWindow().call()

    def pay_request(self, lot, amount, wallet):
        """Nonce, gas and fees for the TAG's payment: the PAY line's numbers."""
        w3 = self.w3
        nonce = w3.eth.get_transaction_count(wallet, "pending")
        call = {"from": wallet, "to": PINNED, "value": amount * UNIT_WEI,
                "data": "0xc290d691" + lot.to_bytes(32, "big").hex()}
        gas = int(self._fresh(lambda: w3.eth.estimate_gas(call), "payment gas estimate") * 1.3)
        tip = w3.to_wei(1.5, "gwei")
        fee = 2 * w3.eth.get_block("latest")["baseFeePerGas"] + tip
        return nonce, gas, fee, tip

    def broadcast(self, lot, amount, nonce, gas, fee, tip, sig_hex, wallet):
        raw = signed_raw(pay_tx(lot, amount, nonce, gas, fee, tip), sig_hex, wallet)
        if raw is None:
            raise RuntimeError("the TAG's payment signature does not recover to its wallet")
        h = self.w3.eth.send_raw_transaction(raw)
        url = f"{ETHERSCAN}/tx/0x{h.hex().removeprefix('0x')}"
        self.log(f"payment from the TAG's own wallet sent: {url}")
        rc = self.w3.eth.wait_for_transaction_receipt(h, timeout=300)
        return rc["status"] == 1, url


# ------------------------------------------------------------------ paytest over a XIAO's USB

def paytest(port, seconds):
    import serial
    ser = serial.Serial(port, 115200, timeout=0.05)
    buf = b""

    def send(line):
        ser.write((line + "\n").encode())
        print(f"   laptop -> TAG  {line}")

    def wait(pattern, timeout):
        nonlocal buf
        rx, end = re.compile(pattern), time.time() + timeout
        while time.time() < end:
            buf += ser.read(4096)
            while b"\n" in buf:
                raw, buf = buf.split(b"\n", 1)
                t = raw.decode(errors="replace").strip()
                if t and not t.startswith(("D> HB", "D> IOX", "D> RUN", "X> ")):
                    print("   TAG ->", t)
                m = rx.search(t)
                if m:
                    return m
        return None

    st = Settler()
    send("ADDR")
    m = wait(r"^D> ADDR (0x[0-9a-fA-F]{40})", 5)
    if not m:
        print("FAIL  no ADDR from the TAG (is firmware 9 on it?)"); return 1
    wallet = m.group(1)
    bal = st.w3.eth.get_balance(wallet)
    print(f"TAG wallet {wallet}: {st.w3.from_wei(bal, 'ether')} Sepolia ETH")
    reg = st.c.functions.tagNumber(wallet).call()
    if not reg:
        print("FAIL  this TAG's wallet is not registered with the contract"); return 1

    lot = int(time.time()) % 1000000000
    price, step = 1900, 100
    send("IDLE"); time.sleep(0.3)
    send(f"LOT {lot} {price} {step} Pay test")
    send(f"LEFT {lot} {seconds}")
    print(f"\n>>> Press BID on TAG {reg} once to bid 2000 (0.002 ETH).\n")
    m = wait(rf"^D> BID {lot} (\d+) \d+ ([0-9a-f]{{128}})$", seconds)
    if not m:
        print("FAIL  no bid"); return 1
    amount, bidsig = int(m.group(1)), m.group(2)
    send(f"ACK {lot} {amount}")
    send(f"CLOSE {lot} WON {amount}")
    st.hammer(lot, amount, bidsig, wallet, "Pay test")
    nonce, gas, fee, tip = st.pay_request(lot, amount, wallet)
    send(f"PAY {lot} {amount} {nonce} {gas} {fee} {tip}")
    print(f"\n>>> The TAG says Press BID to PAY. Press BID once to pay {amount / 1e6} ETH.\n")
    m = wait(rf"^D> PAYTX {lot} {nonce} ([0-9a-f]{{128}})$", seconds)
    if not m:
        print("FAIL  no payment signature from the TAG"); return 1
    seller_before = st.w3.eth.get_balance(st.c.functions.seller().call())
    ok, url = st.broadcast(lot, amount, nonce, gas, fee, tip, m.group(1), wallet)
    send(f"PAID {lot} {'ok' if ok else 'fail'}")
    got = st.w3.eth.get_balance(st.c.functions.seller().call()) - seller_before
    lotrec = st.c.functions.lots(lot).call()
    print(f"\n{'PASS' if ok and lotrec[4] else 'FAIL'}  TAG {reg} paid {amount / 1e6} ETH for lot {lot} from its own wallet; "
          f"seller received {st.w3.from_wei(got, 'ether')} ETH; on chain paid={lotrec[4]}")
    print(f"      {url}")
    return 0 if ok else 1


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("mode", choices=["paytest"])
    ap.add_argument("--port", default="/dev/cu.usbmodem101")
    ap.add_argument("--seconds", type=int, default=600)
    a = ap.parse_args()
    sys.exit(paytest(a.port, a.seconds))
