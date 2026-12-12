<div align="center">

# BaoBid

**An anonymous live auction: every bidder holds a hardware wallet in their hand, and nobody sees their name.**

Each bidder holds a **TAG**, built around a [Dabao](https://www.baochip.com/) board (Baochip-1x).
The chip shows the price on its own screen, signs every bid with a key that never leaves it,
and at the hammer pays for the lot from its own wallet on Ethereum Sepolia.

[![CI](https://github.com/Madxfury/BaoBid/actions/workflows/ci.yml/badge.svg)](https://github.com/Madxfury/BaoBid/actions/workflows/ci.yml)
[![Contract on Sepolia](https://img.shields.io/badge/Sepolia-BaoBidAuction-627EEA?logo=ethereum)](https://sepolia.etherscan.io/address/0x202CbE1bD1c40774D0aDddDeBD436EBd257048eb)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

</div>

---

## The idea

At a live auction, the auctioneer has to trust that the person who raised a hand will pay. BaoBid replaces that trust with signatures, so a bidder never has to say who they are:

- **Bid without your name.** The gateway's screen, the website and the contract only ever see "TAG 1" and its wallet. A TAG can greet its owner by name, but only on its own screen: the TAG does not announce the name, the gateway never shows one, and the website checks the chip's signature on a claim and then forgets the name. Sepolia is public, so this is pseudonymous rather than untraceable: anyone can follow a TAG's wallet, but nothing on it says who holds the TAG.
- **What you see is what you sign.** The TAG's own OLED shows the lot and the exact next bid, in units and in ETH. A bid only exists after a physical press of the BID button, and the chip signs exactly that amount (EIP-712).
- **What you check is what you sign.** Before a claim or a payment, the TAG's screen shows a check code for the exact digest it is about to sign ([ERC-8213](https://github.com/ethereum/ERCs/pull/1639)), and the website shows the same code, with the whole digest, to compare.
- **The chip does the crypto.** The Dabao makes its secp256k1 key from its TRNG, keeps it in on-chip RRAM, signs with its PKE in about 7 ms and hashes with its own hash engine. The firmware never sends the key anywhere, and from firmware 13 the key sits in a vault behind the Baochip's MMU: the auction code runs in supervisor mode and cannot even read it ([proof from TAG 1](docs/bench/fw13-vault-probe-tag1.txt)). It is not in hardware-protected storage yet: someone who reflashes a board could read it ([what we do and don't claim](docs/hardware.md#what-we-dont-claim)).
- **Spending limits live in silicon.** The TAG refuses to sign a bid above its cap, a payment for anything but the price it won, or a transaction with excessive gas.
- **The hammer is on chain.** The winning signed bid is posted to the `BaoBidAuction` contract, which checks the signature. From then on only the winning TAG's wallet can pay, and only the exact amount.
- **Paying is one more press.** The winning TAG blinks `>> Press BID to PAY`. One press signs the payment from the TAG's own wallet, and the ETH goes straight to the seller.

No phone, no browser wallet and no pop-ups: the TAG *is* the wallet.

<div align="center">

![TAG switch-on](docs/screens/tag-boot.gif) ![gateway SOLD](docs/screens/gateway-sold.gif)

*Left: a TAG switching on. Right: the gateway at the hammer. Rendered from the firmware's own drawing code.*

</div>

## Why the Baochip

A TAG asks its holder to trust that it signs only what its screen shows, never above their limit, and never without a press. On a closed secure element that is the vendor's word. On the Baochip it can be checked: the boot chain can be audited from boot1, the TAG firmware builds byte for byte the same in CI, the PKE and hash engine that make every signature are published RTL, the key sits in on-chip RRAM with no external flash to probe, and IRIS can image the die. So the auctioneer does not have to trust the bidder's device and the bidder does not have to trust the auctioneer's: the chip's signature is the bid.

BaoBid uses the PKE for all secp256k1 maths, the hash engine for HMAC-SHA256 nonces and for Keccak-256 (its SHA3 mode, self-tested at boot), the TRNG for the key, RRAM for the key, owner and limit, UDMA for the UART, a BIO core as a second witness of every BID press, and the MMU to keep the key in a machine-mode vault that the auction code cannot map. [How BaoBid uses the Baochip](docs/hardware.md) goes through each part, what we checked and what we don't claim.

## How it fits together

```mermaid
flowchart LR
    subgraph TAG1["TAG 1"]
        D1["Dabao (Baochip-1x)<br/>OLED · BID button · LED<br/>secp256k1 key in RRAM"]
        X1["XIAO ESP32-C3<br/>Bluetooth LE relay"]
        D1 <-- "UART 115200" --> X1
    end
    subgraph TAG2["TAG 2"]
        D2["Dabao (Baochip-1x)"]
        X2["XIAO ESP32-C3"]
        D2 <-- "UART" --> X2
    end
    GW["Gateway<br/>ESP32 · OLED · LEDs · speaker<br/>runs the auction"]
    L["Auctioneer laptop<br/>auctioneer.py"]
    C[("BaoBidAuction<br/>Ethereum Sepolia")]
    X1 <-- "BLE Nordic UART" --> GW
    X2 <-- "BLE Nordic UART" --> GW
    GW <-- "USB serial" --> L
    L -- "closeLot · broadcast TAG-signed payment" --> C
```

The **gateway** judges bids in the order they arrive and drives both TAG screens in real time. In live runs it took 11 to 89 ms from a bid to the TAG showing YOU LEAD. The **laptop** only relays: it cannot create a bid or a payment, because only the TAGs can sign them.

### One lot, start to finish

```mermaid
sequenceDiagram
    autonumber
    actor B as Bidder
    participant T as TAG (Dabao)
    participant G as Gateway
    participant L as Laptop
    participant C as BaoBidAuction

    L->>G: open 1000 100 60 Vintage film camera
    G->>T: LOT · LEFT (countdown)
    B->>T: presses BID
    T->>T: sign EIP-712 Bid(lot, amount)
    T->>G: BID lot amount nonce sig
    G-->>T: ACK (YOU LEAD) · PRICE to the rival
    Note over G: time is up
    G->>L: GW CLOSE lot SOLD tag price
    L->>C: closeLot(lot, amountWei, sig)
    C->>C: ecrecover → registered TAG?
    L->>G: PAY lot amount nonce gas fees
    G->>T: PAY …
    T-->>B: screen blinks "Press BID to PAY"
    B->>T: presses BID
    T->>T: sign EIP-1559 tx pay(lot)
    T->>G: PAYTX lot nonce sig
    G->>L: PAYTX …
    L->>C: broadcast (from the TAG's own wallet)
    C-->>C: exact amount → seller · Paid event
    L->>T: PAID lot ok
```

If the winner does not pay within the contract's pay window (60 s), the laptop offers the lot to the runner-up at **its own** last signed bid (`offerToRunnerUp`), and the runner-up's TAG asks for the payment. `auctioneer.py demo --walk-away` rehearses this: the winner is never asked to pay.

## Proof: it runs on Sepolia

| What | Link |
| --- | --- |
| `BaoBidAuction` contract (source verified on Sourcify, exact match) | [`0x202CbE1b…48eb`](https://sepolia.etherscan.io/address/0x202CbE1bD1c40774D0aDddDeBD436EBd257048eb) |
| TAG 1 wallet, made on the chip | [`0xDa75F8c9…3B3C`](https://sepolia.etherscan.io/address/0xDa75F8c9C17605C481Db954EE722601D24683B3C) |
| TAG 2 wallet, made on the chip | [`0xAF5feA57…0289`](https://sepolia.etherscan.io/address/0xAF5feA571e53d2C3406d5357A6dA1bc441100289) |
| Live two-TAG auction, lot 7: hammer posted on chain | [`closeLot`](https://sepolia.etherscan.io/tx/0x8c89e02bf53217de5515e63e6f741282906892b9dfe42d0a3ef3eb23a2b53ca3) |
| … TAG 2 pays 0.0034 ETH from its own wallet | [`pay(7)`](https://sepolia.etherscan.io/tx/0x519826953ccc4f9265cb6bc861ebccaf488b349fa8acdddeb96eed0047bebe39) |
| Runner-up, lot 11: TAG 2 wins at 1600 and walks away | [`closeLot`](https://sepolia.etherscan.io/tx/0x5313a7e95f9def94060ec5ed49b1742584d5783c658979a043faadc5c7a91fd4) |
| … after the pay window the lot goes to TAG 1 at its own signed bid | [`offerToRunnerUp`](https://sepolia.etherscan.io/tx/0x6c48adb63c5628f9e5de408538ea7027eb58196cab7315598c51006d86f0bafd) |
| … TAG 1 pays 0.0015 ETH from its own wallet | [`pay(11)`](https://sepolia.etherscan.io/tx/0x004770248c04b66e59934b150aff1963b0c23556dcc4c4e643ec27678c06e17b) |

In that run both TAGs bid by hand for 60 seconds: 24 bids, all accepted in the order they reached the gateway. The hammer reached the chain 5 seconds after the close, and the payment was one press later.

## Threat model

| If an attacker controls… | They can | They cannot |
| --- | --- | --- |
| the gateway or the Bluetooth link | show a wrong lot or price on a TAG; drop bids | make a TAG sign an amount its screen did not show, sign without a press, pay more than it won, or pay any address but the contract built into its firmware |
| the laptop (the contract's operator key) | refuse to settle; delay the hammer; register a different wallet as a TAG | forge a bid or a payment from a real TAG (it holds no TAG key); make a TAG pay more than it signed |
| a TAG's firmware update | change that TAG's behaviour | move another TAG's money; the contract still accepts only exact, signed amounts |

Known gap: Bluetooth messages from the gateway are not yet authenticated (see Roadmap).

## Repository

| Path | What |
| --- | --- |
| [`tag/dabao/`](tag/dabao) | Dabao firmware (C, Dabao SDK): screens, 1 ms interrupt-driven BID button with a BIO core as second witness, UDMA UART, auction state |
| [`tag/dabao/eth/`](tag/dabao/eth) | the wallet: Keccak-256 (on the hash engine, software fallback), EIP-712, RLP/EIP-1559, EIP-55 and low-s in portable C; key storage in RRAM; signing on the PKE |
| [`tag/dabao/mside/`](tag/dabao/mside), [`tag/sdk/`](tag/sdk) | firmware 13's vault: the key, the owner record and the hash engine in machine mode, and the SDK patch that lets an app bring its own MMU services |
| [`tag/xiao/`](tag/xiao) | XIAO ESP32-C3 relay: BLE Nordic UART peripheral, forwards only an allow-list of gateway commands |
| [`gateway/`](gateway) | gateway firmware (ESP32, Arduino): dual BLE central, auction rules, OLED, LEDs and sound |
| [`contracts/`](contracts) | `BaoBidAuction.sol`, its deployment record and its exact compiler input |
| [`tools/`](tools) | auctioneer console, Sepolia settlement, deploy tools, hardware tests and the CI test suites |
| [`web/`](web) | the website (Next.js): every lot, payment and TAG wallet, read by the browser straight from Sepolia |

Each folder has its own README with the wiring, the line protocol and test results.

## Build and run

```bash
# laptop tools
python3 -m venv tools/.venv && tools/.venv/bin/pip install -r tools/requirements.txt

# tests that need no hardware (these also run in CI)
tools/.venv/bin/python tools/test_ethcore.py      # TAG crypto vs eth-account: 641 checks
tools/.venv/bin/python tools/contract_test.py     # contract on a local chain: 20 checks

# a live auction with payment: gateway on USB, both TAGs switched on
tools/.venv/bin/python tools/auctioneer.py demo --seconds 60

# the website, on http://localhost:3000
cd web && npm ci && npm run dev
```

Firmware: [`tag/README.md`](tag/README.md) (Dabao SDK + arduino-cli) and [`gateway/README.md`](gateway/README.md). CI builds all four firmware images on every push and publishes the TAG's signed UF2 with its SHA-256.

The TAG build is reproducible: CI, using the pinned SDK and toolchain, produces the same UF2 byte for byte as the local build that was flashed onto both TAGs (SHA-256 `37ea4480…77fc5b4`).

## Hardware

| | Part |
| --- | --- |
| TAG (×2) | Dabao (Baochip-1x), XIAO ESP32-C3, SSD1306/SH1106 128×64 OLED, BID push button, LED, slide switch, battery |
| Gateway | ESP32-WROOM dev board, SH1106 128×64 OLED, green and red LEDs, passive buzzer, slide switch |

## Roadmap

- Authenticate gateway → TAG messages, so the screen itself cannot be spoofed.
- Move the BID-press check and the spending limit into the MMU vault as well, so a bug in the auction code cannot get a signature either.
- Keep the key in the Baochip's key slots, so a reflashed board cannot read it.
- A live room on the website: bids as they happen, not only once a lot is on chain.

## Credits

- [Dabao C SDK](https://github.com/armstrongsubero/dabao-sdk) (Apache-2.0): the hardware drivers, PKE signing, RRAM and TRNG that the TAG firmware is built on.
- [debjit-bw/dabao-hardware-experiments](https://github.com/debjit-bw/dabao-hardware-experiments): found that the hash engine's SHA3 mode is the bare Keccak-f permutation and measured its word order, which the TAG's hardware Keccak follows.
- Built solo for the Dabao hackathon, December 2026.

## License

[MIT](LICENSE) © 2026 Sanskar Parab
