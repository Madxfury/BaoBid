# BaoBid TAG firmware

Each TAG (TAG 1, TAG 2) is a XIAO ESP32-C3 (Bluetooth link to the gateway) wired to a Dabao (BID button, LED, OLED and the TAG's Ethereum wallet). They talk over UART at 115200: XIAO D6 -> Dabao PB13, Dabao PB14 -> XIAO D7.

The Dabao decides what a bid is. The XIAO and the gateway can tell it about a lot, but a `BID` line only leaves the Dabao after a physical BID press, for exactly the price + step shown on its screen, signed by the Dabao's own key. A payment works the same way: the Dabao signs it only after a BID press on its YOU WON screen, for exactly the price it won.

| Folder | Runs on | Built with |
| --- | --- | --- |
| `dabao/` | Dabao (Baochip-1x) | [Dabao C SDK](https://github.com/armstrongsubero/dabao-sdk) (`$DABAO_SDK` below) |
| `dabao/eth/` | Dabao | the wallet: Keccak-256, EIP-712 bid digest, EIP-1559 payment hash, ERC-8213 calldata digest (`ethcore.c`, pure C), Keccak-f on the hash engine (`keccak_hw.c`), key storage and signing (`wallet.c`) |
| `dabao/mside/`, `dabao/bao_mmu_app.h` | Dabao | the MMU vault: machine-mode services for the key, the owner record and the hash engine (BAO_MMU build only; see [sdk](sdk)) |
| `dabao/bio/` | Dabao | the BIO core program that counts BID presses as a second witness (`bio_btn.c`) |
| `xiao/tag_xiao/` | XIAO ESP32-C3 | arduino-cli or Arduino IDE, board XIAO_ESP32C3, USB CDC On Boot enabled |
| `xiao/tag_link_test/` | XIAO ESP32-C3 | step 1 link test (echo check) |
| `../tools/fake_gateway.py` | Mac | Python 3 + pyserial; stands in for the gateway over the XIAO's USB |
| `../tools/ble_gateway_test.py` | Mac | Python 3 + bleak; checks the TAG's Bluetooth link (run it in Terminal so macOS grants Bluetooth) |
| `../tools/wallet_check.py` | Mac | the TAG's address and a signed bid, checked with eth-account |
| `../tools/settle.py paytest` | Mac | one TAG over USB: win a lot, then pay for it on Sepolia from the TAG's wallet |
| `../tools/test_ethcore.py` | Mac / CI | `dabao/eth/ethcore.c` compiled on the host and checked against eth-account (641 checks) |

The same firmware runs on both TAGs. The XIAO looks up its own MAC and tells the Dabao its name:

| TAG | XIAO MAC | Dabao serial |
| --- | --- | --- |
| TAG 1 | 14:63:93:BE:F0:BC | WG6D4M |
| TAG 2 | 14:63:93:BE:F5:94 | SWWJXK |

## Build and flash

Dabao:

```bash
export DABAO_SDK=~/Downloads/dabao-sdk          # where the Dabao C SDK is checked out
ln -sfn "$PWD/tag/dabao" "$DABAO_SDK/examples/baobid_tag"
cd "$DABAO_SDK" && PATH="$PWD/.venv/bin:$PATH" ./bao_flash.sh build baobid_tag
```

Put the Dabao in boot1 (hold PROG, press RESET, release PROG), then:

```bash
cd "$DABAO_SDK" && PATH="$PWD/.venv/bin:$PATH" ./bao_flash.sh flash /dev/cu.usbmodemWG6D4M1 baobid_tag --persistent
```

(TAG 2's Dabao is `/dev/cu.usbmodemSWWJXK1`.) If it says "boot1 is not answering", run it again. `bao_flash.sh` compiles one `.c` file per example, so `main.c` pulls in `eth/ethcore.c` and `eth/wallet.c` with `#include`.

XIAO:

```bash
arduino-cli compile --fqbn esp32:esp32:XIAO_ESP32C3 --output-dir build tag/xiao/tag_xiao
esptool --chip esp32c3 --port /dev/cu.usbmodem101 --after watchdog-reset write-flash 0x0 build/tag_xiao.ino.merged.bin
```

While developing, keep the TAG's slide switch OFF when the Dabao's own USB-C is plugged in. A XIAO reboot when the switch is turned on is expected; the firmware starts cleanly after it.

## Testing without the gateway

```bash
tools/.venv/bin/python tools/fake_gateway.py selftest
tools/.venv/bin/python tools/fake_gateway.py demo --seconds 60
tools/.venv/bin/python tools/fake_gateway.py buttontest --seconds 120
tools/.venv/bin/python tools/wallet_check.py
tools/.venv/bin/python tools/settle.py paytest
```

`selftest` needs no button presses and ends with PASS or FAIL. `demo` runs one auction against a simulated rival; press BID on the TAG to bid. `buttontest` opens no lot and reports every time the BID pin went low, and why a low stretch did or did not count as a press. `wallet_check.py` asks for one press and checks that the bid's signature recovers to the TAG's address. `paytest` asks for two presses (win, then pay) and sends a real payment on Sepolia from the TAG's wallet.

## Wallet

- **Key.** The first time firmware 8 or later runs, the Dabao draws 512 bits from its TRNG, hashes them with Keccak-256 into a secp256k1 private key and keeps it in RRAM at `RRAM_USER_BASE` (0x60160000) as a 48-byte record: magic `BAOBIDK1`, the key, and an 8-byte Keccak check. That area is outside the firmware image (0x60060000 to 0x60160000), so reflashing the TAG keeps the same wallet. A record whose check fails is never overwritten: the TAG shows WALLET ERROR and signs nothing.
- **Address.** Keccak-256 of the public key, shown on the WAITING screen with its EIP-55 checksum and sent as `ADDR`.
- **Signatures.** The chip's PKE signs (secp256k1, RFC 6979 deterministic nonce) in about 7 ms; `s` is always normalised to the low half (EIP-2). The TAG sends `r || s`; the laptop finds `v` by recovering against the TAG's address.
- **Bids.** Each BID is signed as EIP-712 `Bid(uint256 lotId, uint256 amountWei)` with the domain `{name "BaoBid", version "1", chainId 11155111, verifyingContract BaoBidAuction}`. 1 price unit = 0.000001 ETH, so a bid of 6300 is 0.0063 ETH; the screen shows both.
- **Limits on the chip.** No bid above 50000 units (0.05 ETH). A payment must be for exactly the price this TAG won, with gas at most 400000, at most 200 gwei per gas and at most 0.004 ETH of gas in all. The contract address is built into the firmware (`eth/ethcore.h`), so a hacked gateway cannot point a TAG's signatures or money anywhere else.
- **Payment.** After the hammer the laptop sends `PAY` with the nonce, gas and fees; the screen says `>> Press BID to PAY` and the LED blinks. One BID press signs the EIP-1559 transaction `pay(lotId)` from the TAG's wallet to BaoBidAuction for exactly the won price; the laptop only broadcasts it.

## Bluetooth link to the gateway

The XIAO is a BLE peripheral advertising as `BaoBid TAG 1` / `BaoBid TAG 2` with the Nordic UART Service, so the gateway (or nRF Connect on a phone) can talk to it:

| | UUID | |
| --- | --- | --- |
| service | `6E400001-B5A3-F393-E0A9-E50E24DCCA9E` | |
| RX | `6E400002-B5A3-F393-E0A9-E50E24DCCA9E` | gateway writes lines here |
| TX | `6E400003-B5A3-F393-E0A9-E50E24DCCA9E` | TAG notifies lines here |

Lines are the same as below, without the `D> ` prefix, and may be split over several writes or notifications (20-byte chunks): join bytes until `\n`. After subscribing to TX the gateway sends `WHO`; the XIAO answers `HELLO <name> <mac>` itself. The XIAO's USB port stays a second gateway link at the same time.

## Lines on the link

Every line ends with `\n`. The Dabao boot1 console listens on the same pins, so no line may ever equal a boot1 command (`lockdown`, `self_destruct`, `paranoid`, ...): the XIAO forwards only the gateway commands below, and every Dabao line starts with a short tag.

Gateway -> TAG (the XIAO forwards these to the Dabao):

| Line | Meaning |
| --- | --- |
| `LOT <lot> <price> <step> <title>` | a lot opens at `price`; the next bid is `price + step` |
| `PRICE <lot> <price> <lead>` | new highest bid; `lead` is 1 if this TAG holds it |
| `LEFT <lot> <seconds>` | time left on the lot; the TAG counts down on screen (`1:30 left`). Send it with the LOT and again now and then |
| `ACK <lot> <amount>` | this TAG's bid was accepted; it leads |
| `NAK <lot> <reason> [<price>]` | this TAG's bid was refused (e.g. `stale` when another bid got in first, `closed`); `price` = highest bid now. The TAG shows "Too late! Tap again" with the new price; it never raises a bid by itself |
| `CLOSE <lot> WON\|LOST <price>` | the lot is over |
| `IDLE` | no lot open |
| `PING` | answered with `PONG` |
| `T <text>` | link test, echoed as `E T <text>` |
| `ADDR` | answered with the `ADDR` line |
| `PAY <lot> <amount> <nonce> <gas> <maxFeeWei> <tipWei>` | the lot this TAG won can be paid; the TAG asks for a BID press (refused with `ERR pay ...` if it did not win that lot at that price, or the gas is over its limits) |
| `PAID <lot> ok\|fail` | the payment landed on Sepolia, or failed |
| `CLAIM <nonce> <limit> <name>` | someone asks to own this TAG (tap-to-claim, only with no lot open): the TAG shows the name and limit and asks for a BID press within 30 s. `name` is 1 to 12 of `A-Z a-z 0-9 . _ -`; `limit` is the most it may bid, 100 to 50000 units; `name` `-` with limit 0 releases the TAG; `nonce` must be above the last claim's, so an old claim can't be replayed |

XIAO -> Dabao: `NAME <text>` (e.g. `NAME TAG 1`), every 2 s and whenever the Dabao boots.

TAG -> gateway (from the Dabao; on USB each is prefixed `D> `, the XIAO's own messages `X> `):

| Line | Meaning |
| --- | --- |
| `BOOT baobid-tag <version>` | Dabao app started |
| `ADDR <0x address> new=<0/1> sign=<ms> cap=<units> limit=<units> claim=<nonce>` | the TAG's wallet, at boot, on `ADDR` and after a claim; `new=1` when this boot made the key; `limit` = the most it will bid (the owner's limit, or the cap); `claim` = the nonce of the last claim or release. Never the owner's name (anonymous bidding) |
| `BID <lot> <amount> <nonce> <sig>` | BID pressed; `amount` = price + step; nonce counts bids since boot; `sig` = 128 hex digits, `r \|\| s` over the EIP-712 bid digest |
| `PAYTX <lot> <nonce> <sig>` | BID pressed on the pay screen: `r \|\| s` over the EIP-1559 payment transaction described by `PAY` |
| `CLAIMED <nonce> <limit> <sig> <name>` | BID pressed on the claim screen: `r \|\| s` over the EIP-712 digest of `Claim(string name, uint256 limitWei, uint256 nonce)` (same domain as bids, `limitWei` = limit x 10^12, `name` "" for a release). The owner, limit and nonce are saved in RRAM next to the key, so they survive power-off and reflashing |
| `CLAIMNO <nonce> timeout\|lot` | the claim was not signed: nobody pressed BID in 30 s, or a lot opened first |
| `CHIP keccak=<hw\|sw\|sw-mismatch\|sw-timeout> checks=<ok>/<n> keccak_us=<hw>/<sw> pke_sign_ms=<ms> bio=<on\|off\|nostart\|stopped> mmu=<vault\|off>` | right after `ADDR`: where Keccak-256 runs (`hw` = the hash engine, after its boot self-test), how many of its checks passed, the time of one 64-byte hash on the engine and in software (µs, averaged over 50), the boot signature's time on the PKE, the BIO press witness, and whether the key sits in the MMU vault (`vault`, the [BAO_MMU build](sdk)) |
| `HB <s> st=<state> lot=<lot> price=<n> lead=<0/1> left=<s> btn=<n> bad=<n> i2c=<kHz> loop=<ms> tick=<n> held=<0/1> pin=<0/1> runs=<n> rdrop=<n> pay=<0-4> bio=<status> biop=<n> bioff=<n>` | heartbeat every 2 s; `runs` = times the BID pin went low since boot; `pay` = none, asked, signed, paid, failed; `biop` = presses the BIO core counted, `bioff` = times its count disagreed with the CPU's |
| `BTN <n> st=<state> lead=<0/1> lag=<ms>` | BID pressed: state at the press, ms from press to handling |
| `RUN <ms> c=<0/1> h=<0/1>` | diagnostics: the BID pin was low for `ms`; `c=1` it counted as a press; `h=1` it began while the previous press was still being released (contact bounce) |
| `IOX af= oe= pu= in= out= schm= bio=` | diagnostics: port B pin registers (hex), at boot and every 10 s |
| `ST <state> lot=<lot> price=<n> lead=<0/1>` | sent whenever what the screen shows changes |
| `ERR <what>` | a line from the gateway was malformed |
| `PONG` | reply to `PING` |

## Screens and LED

| State | OLED | LED |
| --- | --- | --- |
| idle | WAITING for the next lot, the wallet address (Sepolia); once claimed, the owner's name and bid limit | short blink every 2 s |
| claim | `CLAIM` in the top bar, the name and limit asked for, the check code, `>> Press BID: sign <<` and a 30 s bar; after the press, `Hello, <name>` | |
| open, can bid | title, big price, `BID = <next>` and its value in ETH | blinks 2x a second |
| open, leading | title, big price, YOU LEAD | solid |
| pending | `Bidding <amount>...` | fast flicker |
| won | YOU WON, title, price in units and ETH, payment status | solid; blinks while `>> Press BID to PAY` is shown |
| lost | SOLD to another at price | off |

The BID button (PB4, internal pull-up, Schmitt trigger on) is sampled every 1 ms by a Timer0 interrupt: a press counts after 2 ms low. Release uses an integrator: each high sample counts down from 30, each low sample counts back up, and the button is released at zero, so contact bounce never counts as a second press. At start-up the firmware clears the IOX BIOSEL register (0x5012F200), so no pin is left handed to the BIO co-processor, and then hands over only PB4, as an input, to BIO core 0. That core counts presses on its own clock with the same timings, as a second witness (`dabao/bio/bio_btn.c`); the CPU's count still decides. If the two counts disagree three times, the TAG stops the BIO core and gives the pin back to GPIO. The LED is on whenever the chip sees the BID pin low and flashes for 150 ms on every counted press, so a press that does not light the LED never reached the chip. Measured on TAG 1: presses handled within 1 ms, gateway messages on the TAG within 12 ms. `loop=` in the heartbeat is the longest main-loop pass in ms. The LED is solid while BID is held. "NO LINK" shows if nothing arrives from the XIAO for 5 s. A bid with no answer in 5 s is dropped and can be tried again.

### Screens

Every screen and animation is in `dabao/screen/`: `gfx.c` is the drawing engine (canvas, 5x7 font with sharp 2x and smoothed 3x sizes, the spinning Ethereum mark, effects and the switch-on intro), shared byte for byte with the gateway; `screen.c` draws the TAG's screens from the state `main.c` hands it. Both are plain C, so `dabao/preview/` renders the same code on a Mac:

```sh
cc -O2 -o preview tag/dabao/preview/preview.c
python3 tag/dabao/preview/make_gifs.py ./preview docs/screens     # needs Pillow
```

![TAG switch-on](../docs/screens/tag-boot.gif) ![TAG bidding](../docs/screens/tag-bid.gif) ![TAG won and paid](../docs/screens/tag-won.gif)

Bidding is anonymous, on the screen too: every auction screen shows `TAG 1` (or `TAG 2`) in its top bar, never the owner's name. The name appears only on the TAG's own switch-on card ("Hi <name>") and waiting screen, and the TAG does not send it to the gateway. At switch-on the card stays up for about 3.5 s after it has written itself in, then slides away over 1.2 s, so it can be read. A long lot number shortens to `#` and its last four digits so the top bar never overlaps.

Before a claim or a payment is signed, the screen shows a check code above the press bar: the first and last four hex digits of the digest the chip is about to sign ([ERC-8213](https://github.com/ethereum/ERCs/pull/1639)): the **EIP-712 Digest** for a claim, the **Calldata Digest** of `pay(lotId)` for a payment. The website shows the same code and the whole digest to compare.

![TAG claim with its check code](../docs/screens/tag-claimsign.gif) ![TAG payment with its check code](../docs/screens/tag-paysign.gif)

### Tap to claim

Each TAG has an NFC sticker that holds only a web address, `https://baobid.vercel.app/tags/1` (or `/tags/2`). Nothing secret is on it. Tapping it with a phone opens the TAG's page, where anyone can ask to own the TAG: a name and the most it may bid at once. The request goes to the auctioneer's laptop (`tools/auctioneer.py --site ...`), through the gateway, to the TAG, which shows it on its own screen. Only a BID press makes the Dabao sign it, with the same on-chip key it bids with. The chip then keeps the owner and limit in RRAM, greets the owner by name on its own screen, and refuses to sign any bid above the limit. The website checks that the signature recovers to the TAG's wallet registered on Sepolia, then keeps only that the TAG is claimed, its limit and when: never the name, which neither the website, the gateway nor the contract shows. Releasing a TAG works the same way, with an empty name.

![TAG claimed by tapping its NFC sticker](../docs/screens/tag-claim.gif) ![a claimed TAG bidding up to its limit](../docs/screens/tag-owner.gif)

The OLED runs at 400 kHz I2C (100 kHz fallback). Frames are drawn every 33 ms while something moves, and only the changed columns of each 8-pixel row are sent, so a press is still answered first. Every amount on screen comes from the firmware's own state, the same numbers the chip signs.

## Status

- Step 1, link test: PASS on TAG 1 (2026-12-11).
- Step 2, auction screens and messages: selftest PASS on TAG 1 (14 checks, Dabao firmware 3 with countdown). Live auctions with real BID presses on TAG 1: won at 1600 and at 1400, every press while leading correctly sent nothing.
- Step 3, BLE: `ble_gateway_test.py` PASS on TAG 1 (WHO/HELLO, PING, LOT, IDLE, refused words).
- Dabao firmware 7 on TAG 1: selftest PASS (17 checks). 3-minute live auction: 30 presses all counted (fast tapping included, about 5 a second), all 8 presses made while behind became bids and were accepted, won at 2600; press handled within 3 ms, gateway messages on the screen within 11 ms. The 9 extra pin-low stretches were contact bounce inside a press and correctly did not count.
- TAG 2 (XIAO F5:94 + Dabao SWWJXK), same firmware: selftest PASS (17 checks), 3-minute live auction 8 presses / 8 bids / 8 accepted, won at 2600, no lost or extra presses; `ble_gateway_test.py "TAG 2"` PASS.
- Known: every XIAO reboot prints its ROM boot text on D6 (GPIO21 is the ESP32-C3 boot log pin), so the Dabao counts ~14 `bad` lines per XIAO reset. Harmless.
- Step 4, wallet (Dabao firmware 8, 2026-12-12): TAG 1 wallet `0xDa75F8c9C17605C481Db954EE722601D24683B3C`, TAG 2 wallet `0xAF5feA571e53d2C3406d5357A6dA1bc441100289`, both made on the chip; `wallet_check.py` PASS on both (a signed bid recovers to the TAG's address, low s, the same signature does not fit another amount). One signature takes 6 to 7 ms.
- Step 5, payment (Dabao firmware 9, 2026-12-12): `settle.py paytest` PASS on both TAGs: each won a lot and paid 0.002 ETH from its own wallet on Sepolia ([TAG 2](https://sepolia.etherscan.io/tx/0xfd3217ec7aaad1c78b79b6a94b400544961a5433b04103c0f7b3d8a27c40b537), [TAG 1](https://sepolia.etherscan.io/tx/0x843eddc0fdaeb8ddf005004782470f4364cf730fc429ab884e8e0c00c300ad1a)). Both wallets kept their address through the reflash (`new=0`).
- Dabao firmware 10 and the cool-running XIAO (2026-12-12): animated screens (above), flashed on both TAGs. The slide switch only cuts the Dabao and its screen, so the XIAO used to keep Bluetooth running on the battery with the switch OFF; now, on battery, it deep-sleeps once the Dabao has been silent for 10 s and wakes every second to check for it (USB attached: it never sleeps, so flashing still works). Live lot 13 with both TAGs: 5 presses, 5 bids, 5 accepted, YOU LEAD on the TAG 21 to 34 ms after each bid, sold to TAG 1 at 1500, which paid 0.0015 ETH from its own wallet ([closeLot](https://sepolia.etherscan.io/tx/0x4fe37d9e77500dcf1a4feecd033de7107c22a223710070f4e191944b4d0a63da), [pay](https://sepolia.etherscan.io/tx/0x7074d90c5d2069c2f212f9a8f64a820eecfd0c3fea6e302dde5f0dd2e856dc62)).
- Dabao firmware 11, tap-to-claim (2026-12-12): flashed on TAG 1 (TAG 2 next). Live claim from the laptop: one BID press, the chip signed `Claim("Sanskar", 0.01 ETH, nonce)` and the signature recovers to TAG 1's own wallet; the owner and limit are kept on the chip, and reflashing kept the same wallet.
- Dabao firmware 12, more of the chip (2026-12-12, on both TAGs): Keccak-256 on the hash engine's SHA3 mode with a boot self-test and software fallback, the ERC-8213 digests (a check code on the screen since the screen clean-up), a BIO core counting BID presses as a second witness, and the `CHIP` line.
- Dabao firmware 13, the MMU vault (2026-12-12, proven on TAG 1; final build on both TAGs 2026-12-13): the same firmware built with `BAO_MMU=1` and the [SDK patch](sdk). The auction code runs in supervisor mode; the key, the owner record and the hash engine sit in a machine-mode vault (`dabao/mside/vault.c`) whose RRAM page the app's page table does not map. `CHIP` ends `mmu=vault`. On TAG 1 the probe build hit `MMU: load page fault at 0x60160000` when app code read the key page, and the vault firmware kept its wallet and owner, paid a Sepolia lot and saved a claim ([logs](../docs/bench)).
- Final TAG firmware (2026-12-13, firmware 13 on both TAGs): anonymous bidding (`TAG 1` in the top bar of every auction screen, `ADDR` without the owner's name), the check code in place of the digest pages, and a switch-on card held long enough to read. Both TAGs kept their wallets and limits (`new=0`) and report `CHIP ... mmu=vault`.
- Not yet: the gateway's messages to the TAG are not authenticated, so someone in Bluetooth range could show a wrong price on a TAG's screen. They still cannot make it sign more than its screen shows, pay more than it won, or pay anyone but the contract.
