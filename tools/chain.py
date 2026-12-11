#!/usr/bin/env python3
"""BaoBid on Sepolia: deploy BaoBidAuction and set it up, from the test deployer wallet.

The deployer key lives in ~/.baobid/deployer.json (never in the repo). Its
FIRST transaction must be the deploy: the TAG firmware has the address of
the deployer's first contract built in, and `deploy` refuses to run if the
wallet has sent anything before.

  tools/.venv/bin/python tools/chain.py status
  tools/.venv/bin/python tools/chain.py deploy [--seller 0x...]
  tools/.venv/bin/python tools/chain.py register 1 0xTAG1WALLET
  tools/.venv/bin/python tools/chain.py fund 0xTAGWALLET 0.02
  tools/.venv/bin/python tools/chain.py seller 0xNEWSELLER
  tools/.venv/bin/python tools/chain.py window 60        (seconds the winner has to pay)
"""
import argparse, json, os, sys, time

import rlp
from eth_account import Account
from eth_utils import keccak, to_checksum_address
from web3 import Web3

from contract_build import build

RPC = os.environ.get("BAOBID_RPC", "https://ethereum-sepolia-rpc.publicnode.com")
CHAIN_ID = 11155111
PINNED = "0x202CbE1bD1c40774D0aDddDeBD436EBd257048eb"     # ETH_CONTRACT in tag/dabao/eth/ethcore.h
KEYFILE = os.path.expanduser("~/.baobid/deployer.json")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEPLOYMENT = os.path.join(ROOT, "contracts", "deployment.json")
ETHERSCAN = "https://sepolia.etherscan.io"


def setup():
    w3 = Web3(Web3.HTTPProvider(RPC, request_kwargs={"timeout": 30}))
    if w3.eth.chain_id != CHAIN_ID:
        sys.exit(f"RPC {RPC} is not Sepolia (chain {w3.eth.chain_id})")
    acct = Account.from_key(json.load(open(KEYFILE))["key"])
    return w3, acct


def send(w3, acct, tx, what):
    tx.setdefault("from", acct.address)
    tx["nonce"] = w3.eth.get_transaction_count(acct.address, "pending")
    tx["chainId"] = CHAIN_ID
    base = w3.eth.get_block("latest")["baseFeePerGas"]
    tip = w3.to_wei(1.5, "gwei")
    tx.setdefault("maxPriorityFeePerGas", tip)
    tx.setdefault("maxFeePerGas", 2 * base + tip)
    tx.setdefault("type", 2)
    if "gas" not in tx:
        tx["gas"] = int(w3.eth.estimate_gas(tx) * 1.2)
    h = w3.eth.send_raw_transaction(Account.sign_transaction(tx, acct.key).raw_transaction)
    print(f"{what}: {ETHERSCAN}/tx/0x{h.hex().removeprefix('0x')}")
    rc = w3.eth.wait_for_transaction_receipt(h, timeout=300)
    if rc["status"] != 1:
        sys.exit(f"{what} FAILED (reverted)")
    return rc


def contract(w3):
    abi, _, _ = build()
    return w3.eth.contract(address=PINNED, abi=abi)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status")
    d = sub.add_parser("deploy"); d.add_argument("--seller", default=None)
    r = sub.add_parser("register"); r.add_argument("tag", type=int); r.add_argument("wallet")
    f = sub.add_parser("fund"); f.add_argument("wallet"); f.add_argument("eth", type=float)
    s = sub.add_parser("seller"); s.add_argument("wallet")
    pw = sub.add_parser("window"); pw.add_argument("seconds", type=int)
    a = ap.parse_args()
    w3, acct = setup()
    nonce = w3.eth.get_transaction_count(acct.address)
    bal = w3.eth.get_balance(acct.address)
    first = to_checksum_address(keccak(rlp.encode([bytes.fromhex(acct.address[2:]), 0]))[12:])

    if a.cmd == "status":
        print(f"deployer {acct.address}: {w3.from_wei(bal, 'ether')} ETH, {nonce} transactions sent")
        print(f"contract {PINNED}: {'deployed' if w3.eth.get_code(PINNED) else 'not deployed yet'}")
        if w3.eth.get_code(PINNED):
            c = contract(w3)
            print(f"  seller {c.functions.seller().call()}, pay window {c.functions.payWindow().call()} s")
        return 0

    if a.cmd == "deploy":
        if first != PINNED:
            sys.exit(f"deployer's first contract would be {first}, but the TAGs expect {PINNED}")
        if nonce != 0 or w3.eth.get_code(PINNED):
            sys.exit("the deployer has already sent a transaction: the pinned address is gone or taken")
        if bal < w3.to_wei(0.005, "ether"):
            sys.exit(f"deployer has {w3.from_wei(bal, 'ether')} ETH; fund {acct.address} from a Sepolia faucet first")
        abi, code, std = build()
        seller = Web3.to_checksum_address(a.seller) if a.seller else acct.address
        tx = w3.eth.contract(abi=abi, bytecode=code).constructor(seller).build_transaction({"from": acct.address, "nonce": 0})
        tx.pop("nonce")
        rc = send(w3, acct, tx, "deploy")
        assert rc["contractAddress"] == PINNED, rc["contractAddress"]
        os.makedirs(os.path.join(ROOT, "contracts", "build"), exist_ok=True)
        json.dump(std, open(os.path.join(ROOT, "contracts", "build", "standard-input.json"), "w"), indent=1)
        json.dump({"chainId": CHAIN_ID, "address": PINNED, "deployer": acct.address, "seller": seller,
                   "tx": rc["transactionHash"].hex(), "block": rc["blockNumber"], "time": int(time.time())},
                  open(DEPLOYMENT, "w"), indent=1)
        print(f"BaoBidAuction is live: {ETHERSCAN}/address/{PINNED}")
        return 0

    c = contract(w3)
    if a.cmd == "register":
        send(w3, acct, c.functions.registerTag(a.tag, Web3.to_checksum_address(a.wallet)).build_transaction({"from": acct.address}), f"register TAG {a.tag}")
    elif a.cmd == "seller":
        send(w3, acct, c.functions.setSeller(Web3.to_checksum_address(a.wallet)).build_transaction({"from": acct.address}), "set seller")
    elif a.cmd == "window":
        send(w3, acct, c.functions.setPayWindow(a.seconds).build_transaction({"from": acct.address}), f"pay window {a.seconds} s")
    elif a.cmd == "fund":
        if nonce == 0:
            sys.exit("deploy first: the deployer's first transaction must be the deploy")
        send(w3, acct, {"to": Web3.to_checksum_address(a.wallet), "value": w3.to_wei(a.eth, "ether")}, f"send {a.eth} ETH")
    return 0


if __name__ == "__main__":
    sys.exit(main())
