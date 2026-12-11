# BaoBidAuction (Sepolia)

Live at [`0x202CbE1bD1c40774D0aDddDeBD436EBd257048eb`](https://sepolia.etherscan.io/address/0x202CbE1bD1c40774D0aDddDeBD436EBd257048eb)
on Sepolia (chain 11155111). Source verified on [Sourcify](https://repo.sourcify.dev/11155111/0x202CbE1bD1c40774D0aDddDeBD436EBd257048eb) (exact match). Built with
solc 0.8.28, optimizer on (200 runs), EVM `cancun`; the exact compiler input is
`build/standard-input.json`.

## What it does

Each TAG's Dabao makes its own secp256k1 key on the chip and signs every bid
(EIP-712, domain `BaoBid` / `1` / Sepolia / this contract) for exactly the
amount on its screen: `Bid(uint256 lotId, uint256 amountWei)`.

| Function | Who | What |
|---|---|---|
| `registerTag(tag, wallet)` | operator | TAG 1 / TAG 2 wallet addresses |
| `closeLot(lotId, amountWei, sig, title)` | operator | the hammer: posts the winning signed bid; the signer must be a registered TAG |
| `pay(lotId)` | the winning TAG's own wallet | exactly `amountWei`, forwarded to the seller at once |
| `offerToRunnerUp(lotId, amountWei, sig)` | operator | after `payWindow` (60 s) unpaid: the lot goes to the runner-up at its own signed bid |
| `setSeller`, `setPayWindow` | operator | settings |

The operator is the deployer wallet on the auctioneer's laptop
(`~/.baobid/deployer.json`, never in the repo). 1 auction price unit = 0.000001 ETH
(10^12 wei), so a bid of 3400 is 0.0034 ETH.

The address is pinned in the TAG firmware (`tag/dabao/eth/ethcore.h`): a
hacked gateway cannot point a TAG's signatures or payments at another contract.

## Tools (`tools/`, run with `tools/.venv/bin/python`)

- `contract_test.py`: 20 tests on a local chain (eth-tester); runs in CI.
- `chain.py status | deploy | register | fund | seller | window`.
- `settle.py paytest`: one TAG over its XIAO's USB: win a lot, then pay from the TAG.
- `auctioneer.py demo`: a live two-TAG auction through the gateway that ends
  with the hammer on chain and the winner paying from its TAG.
- `wallet_check.py`: checks a TAG's address and bid signature.

Setup: `python3 -m venv tools/.venv && tools/.venv/bin/pip install -r tools/requirements.txt`
