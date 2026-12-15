# Laptop tools

Python 3.10+. One virtual environment for all of them:

```bash
python3 -m venv tools/.venv
tools/.venv/bin/pip install -r tools/requirements.txt
```

## Run the auctioneer as a service (no terminal before each auction)

On the Mac the gateway is plugged into, once:

```bash
tools/auctioneer-service.sh install
```

From then on the console runs in the background: it starts at login, restarts if it ever stops, finds the gateway whenever it is plugged in, and keeps [`/admin`](https://baobid.vercel.app/admin) and [`/live`](https://baobid.vercel.app/live) connected. To run an auction, switch on the gateway and the TAGs and use **Add and start lot** on the dashboard, from the laptop or a phone.

| Command | What it does |
| --- | --- |
| `status` | running? and the last log lines (`~/.baobid/auctioneer.log`) |
| `logs` | follow the log |
| `stop` / `start` / `restart` | `stop` frees the gateway's USB port for `demo`, `claim` or `selftest`; it starts again at the next login or with `start` |
| `run` | stop the service and open the console in this terminal, to type commands |
| `install` | again after changing the tools: it runs a copy in `~/.baobid/service` (macOS keeps background services out of Desktop, Documents and Downloads) |
| `uninstall` | remove it; the operator key and logs in `~/.baobid` stay |

It needs the operator key in `~/.baobid/deployer.json`: the site accepts only the laptop that signs with the contract's operator key. `BAOBID_SITE` points it at another deployment.

| Tool | Needs | What it does |
| --- | --- | --- |
| `auctioneer-service.sh` | macOS | runs `auctioneer.py console --service --site …` under launchd (above) |
| `service_test.py` | nothing | the console keeps running with no terminal, and the launchd file is right |
| `wallet_learning_test.py` | nothing | a TAG that misses the wallet question is asked again (every 15 s, and before each lot), so every sold lot can settle |
| `claim_after_lot_test.py` | nothing | a claim or release from a TAG's NFC page after a sold lot: the console clears the screens first, so the TAG takes it; it waits, with a reason for the page, while a lot is open or the TAG is off |
| `relay_keepalive_test.py` | nothing | the console keeps one connection open to the website, so each bid reaches the live screen without a new TLS handshake |
| `auctioneer.py` | gateway on USB | auction console; `selftest` (21 checks, no presses); `demo`: one live lot, then the hammer on Sepolia and the winner pays from its TAG (`--walk-away`: the runner-up pays instead) |
| `settle.py` | Sepolia | the settlement steps used by `auctioneer.py`; `paytest`: one TAG over its XIAO's USB, win a lot and pay for it |
| `chain.py` | Sepolia | `status`, `deploy`, `register`, `fund`, `seller`, `window` for BaoBidAuction, from the deployer wallet in `~/.baobid/deployer.json` |
| `contract_test.py` | nothing | 20 tests of BaoBidAuction on a local chain (eth-tester): signatures, who may pay, exact amounts, runner-up |
| `test_ethcore.py` | a C compiler | the TAG's `ethcore.c` compiled on the host and checked against eth-account: 581 checks |
| `contract_build.py` | nothing | compiles the contract with solc 0.8.28; used by the others |
| `wallet_check.py` | one TAG on USB | the TAG's address, and a signed bid recovered to it (one BID press) |
| `fake_gateway.py` | one TAG on USB | stands in for the gateway: `selftest`, `demo`, `buttontest` |
| `gateway_link_test.py` | gateway on USB | both TAGs' Bluetooth links through the gateway (15 checks) |
| `ble_gateway_test.py` | Bluetooth | one TAG's Bluetooth link straight from the laptop (bleak) |

`test_ethcore.py` and `contract_test.py` need no hardware and run on every push (`.github/workflows/ci.yml`).

Sepolia RPC: `https://ethereum-sepolia-rpc.publicnode.com` by default; set `BAOBID_RPC` to use another. A public endpoint can answer from a node a block behind, so `settle.py` retries a gas estimate that reverts right after its own transaction for up to 30 s.
