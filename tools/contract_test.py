#!/usr/bin/env python3
"""Tests BaoBidAuction on a local in-memory chain (eth-tester, py-evm).

Two simulated TAG wallets sign bids the same way the Dabao does (EIP-712
Bid(lotId, amountWei), r || s with low s) and pay with their own EIP-1559
transactions. Ends with PASS or FAIL.

  tools/.venv/bin/python tools/contract_test.py
"""
import sys
from eth_account import Account
from eth_account.messages import encode_typed_data
from eth_tester.exceptions import TransactionFailed
from web3 import Web3, EthereumTesterProvider
from web3.exceptions import ContractLogicError

from contract_build import build

results = []


def check(name, ok):
    results.append(ok)
    print(("PASS  " if ok else "FAIL  ") + name)


def sign_bid(key, chain_id, contract, lot, amount_wei):
    msg = encode_typed_data(full_message={
        "types": {"EIP712Domain": [{"name": "name", "type": "string"}, {"name": "version", "type": "string"},
                                   {"name": "chainId", "type": "uint256"}, {"name": "verifyingContract", "type": "address"}],
                  "Bid": [{"name": "lotId", "type": "uint256"}, {"name": "amountWei", "type": "uint256"}]},
        "primaryType": "Bid",
        "domain": {"name": "BaoBid", "version": "1", "chainId": chain_id, "verifyingContract": contract},
        "message": {"lotId": lot, "amountWei": amount_wei}})
    s = Account.sign_message(msg, key)
    return s.r.to_bytes(32, "big") + s.s.to_bytes(32, "big") + bytes([s.v])


def reverts(fn):
    try:
        r = fn()
        return r is not None and hasattr(r, "get") and r.get("status") == 0   # a mined transaction that reverted
    except (ContractLogicError, TransactionFailed, ValueError):
        return True


def main():
    abi, code, _ = build()
    w3 = Web3(EthereumTesterProvider())
    acc = w3.eth.accounts
    operator, seller, stranger = acc[0], acc[1], acc[2]
    tag1, tag2, fake = Account.create(), Account.create(), Account.create()
    for t in (tag1, tag2, fake):
        w3.eth.send_transaction({"from": acc[3], "to": t.address, "value": w3.to_wei(1, "ether")})

    C = w3.eth.contract(abi=abi, bytecode=code)
    addr = w3.eth.get_transaction_receipt(C.constructor(seller).transact({"from": operator}))["contractAddress"]
    c = w3.eth.contract(address=addr, abi=abi)
    cid = w3.eth.chain_id
    unit = 10**12
    print(f"deployed at {addr} on local chain {cid}")

    c.functions.registerTag(1, tag1.address).transact({"from": operator})
    c.functions.registerTag(2, tag2.address).transact({"from": operator})
    check("TAGs registered", c.functions.tagNumber(tag1.address).call() == 1 and c.functions.tagNumber(tag2.address).call() == 2)
    check("only the operator registers TAGs", reverts(lambda: c.functions.registerTag(3, fake.address).transact({"from": stranger})))

    lot, amt = 41, 6300 * unit
    sig1 = sign_bid(tag1.key, cid, addr, lot, amt)
    check("bidSigner recovers TAG 1", c.functions.bidSigner(lot, amt, sig1).call() == tag1.address)
    check("a signature does not fit another amount", c.functions.bidSigner(lot, amt + unit, sig1).call() != tag1.address)
    hi = bytearray(sig1)
    s = int.from_bytes(hi[32:64], "big")
    n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
    hi[32:64] = (n - s).to_bytes(32, "big"); hi[64] = 55 - hi[64]
    check("high-s copy of a signature is refused", reverts(lambda: c.functions.bidSigner(lot, amt, bytes(hi)).call()))
    fsig = sign_bid(fake.key, cid, addr, lot, amt)
    check("closeLot refuses a bid from a wallet that is not a TAG", reverts(lambda: c.functions.closeLot(lot, amt, fsig, "x").transact({"from": operator})))
    check("only the operator closes lots", reverts(lambda: c.functions.closeLot(lot, amt, sig1, "x").transact({"from": stranger})))

    c.functions.closeLot(lot, amt, sig1, "Vintage film camera").transact({"from": operator})
    L = c.functions.lots(lot).call()
    check("closeLot records TAG 1 as winner at 0.0063 ETH", L[0] == tag1.address and L[2] == amt)
    check("a lot closes only once", reverts(lambda: c.functions.closeLot(lot, amt, sig1, "x").transact({"from": operator})))

    def pay_from(tag, lot_id, value):
        tx = c.functions.pay(lot_id).build_transaction({
            "from": tag.address, "value": value, "nonce": w3.eth.get_transaction_count(tag.address),
            "gas": 100000, "maxFeePerGas": w3.to_wei(5, "gwei"), "maxPriorityFeePerGas": w3.to_wei(1, "gwei"),
            "chainId": cid, "type": 2})
        raw = Account.sign_transaction(tx, tag.key).raw_transaction
        return w3.eth.get_transaction_receipt(w3.eth.send_raw_transaction(raw))

    check("TAG 2 (not the winner) cannot pay", reverts(lambda: pay_from(tag2, lot, amt)))
    check("TAG 1 cannot pay a different amount", reverts(lambda: pay_from(tag1, lot, amt - unit)))
    before = w3.eth.get_balance(seller)
    rc = pay_from(tag1, lot, amt)
    check("TAG 1 pays from its own wallet (signed EIP-1559 tx)", rc["status"] == 1)
    check("seller received exactly 0.0063 ETH", w3.eth.get_balance(seller) - before == amt)
    ev = c.events.Paid().process_receipt(rc)[0]["args"]
    check("Paid event names lot, TAG 1 and amount", ev["lotId"] == lot and ev["tag"] == 1 and ev["amountWei"] == amt)
    check("a lot is paid only once", reverts(lambda: pay_from(tag1, lot, amt)))

    # runner-up: TAG 1 wins lot 42 but does not pay; TAG 2's own last bid takes it
    lot2 = 42
    c.functions.closeLot(lot2, 3000 * unit, sign_bid(tag1.key, cid, addr, lot2, 3000 * unit), "Lamp").transact({"from": operator})
    sig2 = sign_bid(tag2.key, cid, addr, lot2, 2900 * unit)
    check("runner-up offer is refused while the winner can still pay", reverts(lambda: c.functions.offerToRunnerUp(lot2, 2900 * unit, sig2).transact({"from": operator})))
    w3.provider.ethereum_tester.time_travel(w3.eth.get_block("latest")["timestamp"] + 121)
    w3.provider.ethereum_tester.mine_blocks()
    check("the winner's own bid cannot be the runner-up",
          reverts(lambda: c.functions.offerToRunnerUp(lot2, 2900 * unit, sign_bid(tag1.key, cid, addr, lot2, 2900 * unit)).transact({"from": operator})))
    c.functions.offerToRunnerUp(lot2, 2900 * unit, sig2).transact({"from": operator})
    check("after the pay window the lot goes to TAG 2 at its own bid", c.functions.lots(lot2).call()[0] == tag2.address)
    check("TAG 1 can no longer pay for it", reverts(lambda: pay_from(tag1, lot2, 3000 * unit)))
    check("TAG 2 pays 0.0029 ETH", pay_from(tag2, lot2, 2900 * unit)["status"] == 1)

    print("\n" + ("ALL PASS" if all(results) else "SOME CHECKS FAILED") + f"  ({sum(results)}/{len(results)})")
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
