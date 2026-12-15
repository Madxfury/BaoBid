# BaoBid gateway firmware

The gateway is the auctioneer's box: an ESP32-WROOM with an OLED, a green and a red LED, a speaker and a slide switch, plugged into the auctioneer's laptop by USB. It links to TAG 1 and TAG 2 over Bluetooth and runs the auction itself. The laptop opens and closes lots; the gateway judges every bid, in the order the bids reach it.

The gateway holds no keys and signs nothing. It passes each TAG's signed bids and signed payment to the laptop, which posts them to the BaoBidAuction contract on Sepolia (see `../contracts/`).

| Folder / file | Runs on | |
| --- | --- | --- |
| `baobid_gateway/` | gateway ESP32 | Arduino sketch, board "ESP32 Dev Module" (`esp32:esp32:esp32`), ESP32 core 3.3.12, no extra libraries |
| `../tools/auctioneer.py` | laptop | auction console, `selftest` and `demo`; `demo` also settles the sold lot on Sepolia |
| `../tools/gateway_link_test.py` | laptop | Bluetooth link check of both TAGs through the gateway |
| `preview/` | Mac | renders the gateway's screens to GIFs from the same `gw_screen.h` |

The screens are in `baobid_gateway/gw_screen.h`, drawn with `gfx.h`, a byte-for-byte copy of the TAG's `tag/dabao/screen/gfx.c` (`tools/check_gfx_copy.sh` checks it): the TAGs' switch-on intro, a lobby with both TAGs' live status, bidding with a rolling price and a countdown bar, and a gavel strike with fireworks at SOLD. The box's display window hides the panel's bottom rows, so nothing is drawn below row 58.

```sh
cc -O2 -o gwpreview gateway/preview/preview.c
python3 tag/dabao/preview/make_gifs.py ./gwpreview docs/screens --prefix=gateway
```

![gateway switch-on and lobby](../docs/screens/gateway-boot.gif) ![gateway bidding](../docs/screens/gateway-bid.gif) ![gateway SOLD](../docs/screens/gateway-sold.gif)

## Hardware

The box and its wiring, reused from the author's earlier Bid3 gateway:

| Part | Pin |
| --- | --- |
| OLED, SH1106 128x64, I2C address 0x3C | SDA GPIO21, SCL GPIO22 (400 kHz) |
| green LED, 330 ohm | GPIO25 |
| red LED, 330 ohm | GPIO26 |
| speaker (passive buzzer module) | GPIO27 |
| slide switch | powers the OLED and the speaker only |
| USB (CH340) | `/dev/cu.usbserial-10` on the Mac (`-110` on some ports) |

The ESP32 always runs from USB, so Bluetooth and the auction keep going with the switch OFF. The firmware sees the switch through the OLED: while the OLED does not answer, the screen, LEDs and speaker stay off, and they come back with a short tune when it is switched ON.

Opening the USB port restarts the gateway (the board's auto-reset circuit). Start the console before the auction and keep it open: a restart drops an open lot, and the TAGs reconnect and go back to WAITING within a few seconds.

## Build and flash

```bash
ARDUINO_CLI="/Applications/Arduino IDE.app/Contents/Resources/app/lib/backend/resources/arduino-cli"
cd gateway
"$ARDUINO_CLI" compile --fqbn esp32:esp32:esp32 --output-dir build baobid_gateway
"$ARDUINO_CLI" upload -p /dev/cu.usbserial-10 --fqbn esp32:esp32:esp32:UploadSpeed=460800 --input-dir build baobid_gateway
```

No button needs pressing; the upload resets the board by itself. This writes the bootloader, partition table and app and leaves the NVS area alone. A full copy of the old Bid3 flash is kept outside the repo; write it back with `esptool --port /dev/cu.usbserial-10 write-flash 0 <backup>.bin` to return to the old firmware.

## Running an auction

```bash
tools/.venv/bin/python tools/auctioneer.py
```

Then type, for example:

```
open 1000 100 60 Vintage film camera
```

That opens the next lot at 1000, with a step of 100 and 60 seconds on the clock. Each BID press on a TAG bids exactly the amount on its screen (price + step). Other commands: `close` (hammer now), `cancel`, `idle` (clear the result from the screens), `time <seconds>`, `status`, `beep`, `quit`.

Checks:

```bash
tools/.venv/bin/python tools/gateway_link_test.py
tools/.venv/bin/python tools/auctioneer.py selftest
tools/.venv/bin/python tools/auctioneer.py demo --seconds 60
```

`gateway_link_test.py` and `selftest` need both TAGs switched ON and no presses. `demo` opens one lot; press BID on both TAGs and it reports presses, bids, accepted and too-late bids, and how long a bid took to come back as YOU LEAD on the TAG. Then it settles the lot on Sepolia (`--no-pay` skips this):

1. the laptop asks both TAGs for their wallet (`1 ADDR`, `2 ADDR`) and posts the winner's signed bid to `closeLot`;
2. it sends the winner `PAY` with the nonce, gas and fees; the TAG blinks `>> Press BID to PAY`;
3. one BID press: the TAG answers `PAYTX` with its signature, the laptop broadcasts the transaction and sends `PAID`;
4. if the winner has not paid when the contract's pay window (60 s) ends, the lot goes to the runner-up at its own last signed bid (`offerToRunnerUp`, then `award`), and the runner-up's TAG asks for the payment. `--walk-away` rehearses this: the winner is never asked to pay.

The gateway screen shows each step under SOLD (`paynote`).

## Bluetooth

The gateway is a BLE central. It scans for the names `BaoBid TAG 1` and `BaoBid TAG 2` (in the TAGs' scan responses), connects to both at once, asks for a 247-byte MTU and a 7.5 to 15 ms connection interval, subscribes to the Nordic UART Service TX characteristic and writes lines to RX (see `../tag/README.md`). It sends `WHO` and accepts the TAG only if the name and MAC in its `HELLO` match `config.h`. Scanning stops while both TAGs are linked.

A TAG whose XIAO answers but whose Dabao sends nothing for 5 s is shown as switched OFF (the XIAO keeps running on its battery with the TAG's switch OFF).

## Auction rules

- One lot at a time. A lot opens at its start price; the next bid is always price + step.
- A `BID <lot> <amount> <nonce> <sig>` is accepted if the lot is open, time is not up, the TAG is not already leading and `amount` = price + step. The TAG gets `ACK`, the other TAG gets `PRICE <lot> <price> 0`.
- Otherwise it is refused: `NAK <lot> stale <price>` when another bid got in first, `NAK <lot> closed` after the close. A leader that repeats its winning amount (it missed the ACK) gets the ACK again.
- When time is up the lot is sold to the leader (`CLOSE <lot> WON <price>` to the winner, `CLOSE <lot> LOST <price>` to the other) or unsold (both TAGs back to WAITING). The time is checked before any waiting bid is looked at, so nothing is accepted after the close.
- `LEFT <lot> <seconds>` goes to both TAGs when the lot opens and every 10 s.
- A TAG that links, boots, or whose heartbeat disagrees twice in a row with the auction (state, lot, price, lead or time left) is sent the whole state again (`GW RESYNC`).
- Lot numbers keep counting across restarts (stored in the ESP32's NVS).

## USB lines

115200 baud, one line per message, `\n` at the end.

Laptop to gateway:

| Line | |
| --- | --- |
| `open <price> <step> <seconds> <title>` | open the next lot; seconds 5 to 86400, title up to 42 characters |
| `close` | close the open lot now |
| `cancel` | call the open lot off; TAGs back to WAITING |
| `idle` | after a close, clear the result from the screens |
| `time <seconds>` | set the time left on the open lot |
| `status` | `GW TAG`, `GW LOT` and `GW STATUS` lines |
| `beep` | play a test tune, flash both LEDs |
| `award <n> <price>` | after a SOLD lot: the winner did not pay, the lot goes to TAG n at `price`; both TAGs are sent the new result |
| `cap <n> <units>\|off` | the most TAG n's wallet can pay; a bid above it is refused with `NAK <lot> wallet <price>`, so a lot is never sold to a TAG that cannot pay for it |
| `paynote <text>` | payment status shown at the bottom of the SOLD screen (up to 21 characters) |
| `1 <line>`, `2 <line>`, `* <line>` | send a raw line to TAG 1, TAG 2 or both (tests) |

Gateway to laptop:

| Line | |
| --- | --- |
| `GW READY baobid-gateway <version> mac=<mac> reset=<why> last_lot=<n>` | after every start |
| `GW LINK <n> up rssi=<dBm>` / `down` / `fail <why>` | Bluetooth link to TAG n |
| `GW HELLO <n> <mac>` | TAG n's identity checked |
| `GW WRONG <n> ...` | HELLO did not match `config.h`; the link is dropped |
| `GW TAG <n> searching\|linking\|linked\|ready\|off` | TAG n's state changed |
| `GW LOT <lot> open price=<p> step=<s> secs=<t> title=<title>` | lot opened |
| `GW BID <lot> <n> <amount> ACK [repeat]` | TAG n's bid accepted |
| `GW BID <lot> <n> <amount> NAK stale\|leading <price>` / `NAK closed` / `NAK wallet <cap>` | TAG n's bid refused |
| `GW CAP <n> <units>\|off` | TAG n's wallet cap changed |
| `GW PRICE <lot> <price> leader=<n>` | new highest bid |
| `GW LEFT <lot> <seconds>` | every 10 s and each of the last 5 seconds |
| `GW CLOSE <lot> SOLD <n> <price>` / `UNSOLD <price>` | lot closed |
| `GW CANCEL <lot>` / `GW IDLE <lot>` | lot called off / result cleared |
| `GW AWARD <lot> <n> <price>` | the lot was given to the runner-up |
| `GW RESYNC <n> (<heartbeat>)` | TAG n was out of step and was sent the state again |
| `GW OLED on\|off` | slide switch ON / OFF |
| `GW STATUS up=<s> oled=<0/1> tag1=<state> tag2=<state> lot=<phase>` | every 10 s |
| `GW ERR ...`, `GW NOLINK <n> <line>` | refused command; line not sent (TAG not linked) |
| `1< <line>`, `1> <line>` | every line from / to TAG 1 (`2<`, `2>` for TAG 2) |

## Screen, LEDs, sounds

| | OLED | LEDs | Speaker |
| --- | --- | --- | --- |
| no lot | each TAG: READY / switched OFF / searching | green on when both TAGs are ready, blinking with one | tune when a TAG links (1 or 2 high notes), falling notes when one drops |
| lot open | lot number, time left, title, big price, who leads, next bid | green pulse every second; red blinks in the last 10 s | rising chime at open; a bid beep (different for TAG 1 and TAG 2); low buzz for a refused bid; ticks in the last 5 s |
| sold | price, the winning TAG and the payment status | green on | fanfare |
| unsold | UNSOLD | red for 3 s | two falling notes |

Red also blinks briefly every 2 s while a TAG is not ready.

## Status

- Step 1, Bluetooth links (2026-12-11): `gateway_link_test.py` PASS, 15 checks with both TAGs. Both TAGs linked within 4 s of a restart; PING round trip laptop to TAG and back 33 to 57 ms; 30 echo lines per TAG intact (split over 20-byte notifications).
- Step 2, auction (2026-12-11): `auctioneer.py selftest` PASS, 21 checks (lot on both screens, countdown and `time`, unsold close, cancel, refused commands, automatic resync of a TAG knocked out of step).
- Live auction (2026-12-11), 3-minute lot, both TAGs bidding against each other by hand: TAG 1 36 presses / 27 bids / 27 accepted, TAG 2 33 presses / 26 bids / 26 accepted, no refusals, sold to TAG 1 at 6300. Presses that sent no bid were made while that TAG already led. From a BID reaching the laptop to the TAG reporting YOU LEAD: 21 to 56 ms (median 34); the other TAG showed the new price after a median 34 ms. Bids from the two TAGs 78 ms apart were both taken in order.
- Gateway firmware 3 (2026-12-12): `award` and `paynote`; `selftest` PASS, 21 checks.
- Live auction with payment (2026-12-12): lot 7, 60 s, both TAGs bidding by hand: 24 bids, all accepted, sold to TAG 2 at 3400. The hammer was on chain 5 s later ([closeLot](https://sepolia.etherscan.io/tx/0x8c89e02bf53217de5515e63e6f741282906892b9dfe42d0a3ef3eb23a2b53ca3)); one BID press on TAG 2 paid 0.0034 ETH from its own wallet ([pay](https://sepolia.etherscan.io/tx/0x519826953ccc4f9265cb6bc861ebccaf488b349fa8acdddeb96eed0047bebe39)).
- Runner-up, live (2026-12-12): lot 11, both TAGs bidding, sold to TAG 2 at 1600; TAG 2 walked away (`--walk-away`). After the pay window the contract gave the lot to TAG 1 at its own signed bid of 1500 ([offerToRunnerUp](https://sepolia.etherscan.io/tx/0x6c48adb63c5628f9e5de408538ea7027eb58196cab7315598c51006d86f0bafd)), the gateway moved YOU WON to TAG 1, and one press paid 0.0015 ETH from TAG 1's wallet ([pay](https://sepolia.etherscan.io/tx/0x004770248c04b66e59934b150aff1963b0c23556dcc4c4e643ec27678c06e17b)).
- Gateway firmware 4 (2026-12-12): the animated screens above, 30 frames a second with only changed columns sent. Live lot 13 with both TAGs: 5 bids, all accepted, sold to TAG 1 at 1500 and paid from its wallet.
- Gateway firmware 5 (2026-12-12): asks each TAG for its owner on link-up (`GW OWNER`) and shows names in place of TAG 1 / TAG 2.
- Gateway firmware 6 (2026-12-13), anonymous bidding: the room's screen only ever says `TAG 1` / `TAG 2` (`TAG 1 LEADS`, `TAG 1 WINS`), never an owner's name. The `GW OWNER` line and the `ADDR` request on link-up are gone, and from TAG firmware 13 the TAGs no longer send their owner's name anyway.
- Gateway firmware 7 (2026-12-13): the BaoBid name card after the switch-on intro now stays up 4.8 s (was 1.2 s), as long as on the TAGs, then slides away as before.
- Gateway firmware 8 (2026-12-13): the laptop tells the gateway how much each TAG's wallet can pay (`cap`), and the gateway refuses a bid above it, so the hammer never falls on a bid its TAG cannot pay.
- Not yet: Bluetooth messages are not authenticated, so someone in range could pose as the gateway and show a wrong lot on a TAG. Bids and payments are still safe: each is signed on the TAG for exactly what its screen shows, and the contract checks every signature.
