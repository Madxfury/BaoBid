# How BaoBid uses the Baochip

A TAG is a Dabao board (Baochip-1x) with an OLED, a BID button and an LED. This page goes through the parts of the chip, says which ones BaoBid uses and how, and says plainly what it does not do.

Paths are in this repo unless they start with `sdk/`, which means the [Dabao C SDK](https://github.com/armstrongsubero/dabao-sdk) the TAG firmware is built on.

## Why an open chip

A TAG asks the person holding it to trust three things:

1. it signs only the price on its own screen, and only after a press of BID;
2. it never signs a bid above its owner's limit;
3. its key cannot be copied out.

On a closed secure element you take the vendor's word for all three. On the Baochip you can check them yourself, at every layer:

- **The software.** boot1's `audit` command hashes the boot chain, and we ran it on both boards before the first flash. The TAG firmware is built from this repo byte for byte: CI and the laptop produce the same UF2, and CI prints its SHA-256.
- **The crypto hardware.** The PKE and hash engine that make every signature are published RTL ([baochip/baochip-1x](https://github.com/baochip/baochip-1x)). Anyone can read them and simulate them, and we checked their output against software on the board (see below).
- **The storage.** The key, the owner and the limit live in on-chip RRAM. There is no external flash chip and no memory bus on the board to probe.
- **The silicon.** IRIS can image the die through its back side and compare it with the published layout.

So neither side has to trust the other's device. The auctioneer does not have to trust the bidder's TAG, and the bidder does not have to trust the auctioneer's gateway: the chip's signature is the bid.

## Summary

| The chip offers | What BaoBid does with it |
| --- | --- |
| **PKE (public-key engine)** | All secp256k1 maths: making the public key, signing every bid, claim and payment, and the boot self-test that verifies a signature. About 7 ms a signature |
| **Hash engine, SHA-256 and HMAC** | The RFC 6979 nonce of every signature, computed as HMAC-SHA256 on the engine |
| **Hash engine, SHA3 mode** | Ethereum's Keccak-256 runs on it, self-tested at boot with software as the fallback (firmware 12) |
| **BIO (I/O cores)** | Core 0 watches the BID button as a second witness and counts presses on its own clock (firmware 12) |
| **TRNG** | Makes the wallet key on the chip at first boot |
| **RRAM (4 MiB, on chip)** | The key, the owner record and the bid limit survive resets and reflashes. The firmware runs from it |
| **UDMA** | The UART link to the XIAO receives into a DMA ring, so no byte is lost while the screen redraws |
| **MMU** | The key and the owner record live in a machine-mode vault; the auction code runs in supervisor mode, and its page table has no mapping for their RRAM page (firmware 13, proven on TAG 1, running on both TAGs) |
| **Security sensors, mesh** | Not used (see "Not used yet") |
| **Key slots** | Not used: the C SDK refuses writes there, and the keystore that owns them is a Xous service |
| **IRIS** | Not used by the project; available to anyone who wants to check the die |

## The PKE: every signature is made by the engine

`tag/dabao/eth/wallet.c` calls the SDK's ECDSA (`sdk/src/bao1x/hardware_sign/ecdsa.c`). That code does its point maths on the PKE through `pke_ecc_point_mul_base` and `pke_ecc_point_mul`, the register sequences CrossBar published in its Daric SDK. So a bid signature is computed by the chip's own crypto engine, as CrossBar recommended at the office hours.

Two details matter:

- boot1 leaves the PKE on the raw 2 GHz PLL1 clock, where it stalls or gives wrong answers. The SDK's `pke_clock_init` slows it to a clock it runs on. At least one other Dabao project reports that the PKE never finished a job for them; on both TAGs it has signed every bid since firmware 9.
- At every boot the TAG signs a test digest and verifies the signature again on the engine before it accepts a lot (in `wallet_init`). A TAG whose engine misbehaves says so on its screen and never bids.

The nonce of each signature follows RFC 6979, so it never depends on the random generator at signing time. Its HMAC-SHA256 runs on the hash engine.

## Keccak-256 on the hash engine

Everything Ethereum signs is a Keccak-256 digest. The chip's hash engine lists SHA3 among its modes, and its RTL (`combohasha.sv`, `hashcore_sha3.sv`) shows that this mode is the bare Keccak-f[1600] permutation: it loads the 50-word state, runs the 24 rounds and writes the state back, with the padding left to software. That is exactly what Keccak-256 needs, because Ethereum's Keccak differs from SHA-3 only in its padding.

From firmware 12 the TAG runs the sponge (absorb, pad with `0x01 … 0x80`, squeeze) in C and every permutation on the engine (`tag/dabao/eth/keccak_hw.c`). The engine reads its round constants and rotation table from its own RAM, which only its INIT step fills, so the TAG writes both tables and runs INIT before each permutation; that also survives the PKE and the SHA-256 driver reusing the same RAM.

At boot it checks the engine three ways: the Keccak team's test vector for the all-zero state, the published Keccak-256 of `""` and `"abc"`, and the software Keccak on 23 inputs from 0 to 300 bytes, around every block boundary. Only if every check matches does it switch the engine on; otherwise, and if the engine ever times out, the TAG keeps using software. The boot screen says `keccak hw` or `keccak sw`, and the `CHIP` line after `ADDR` gives the result, the number of checks passed and the time of one 64-byte hash on the engine and in software, averaged over 50. The address, the EIP-712 digests and the payment transaction hash all go through it.

Credit: the `debjit-bw/dabao-hardware-experiments` project found this mode in the RTL and measured the word order on an A0 board. Our C version follows that finding.

## The check code on the screen (ERC-8213)

Before a claim or a payment is signed, the TAG's screen shows a check code above the press bar: the first and last four hex digits of the exact 32-byte digest it is about to sign, the way wallets shorten an address. The digests are the ones [ERC-8213 Verifiable Signing](https://github.com/ethereum/ERCs/pull/1639) defines:

- a claim signs its **EIP-712 Digest**, `keccak256("\x19\x01" ‖ domainSeparator ‖ hashStruct(Claim))`;
- a payment signs the transaction for `pay(lotId)`, whose **Calldata Digest** is `keccak256(uint256(36) ‖ calldata)`.

The website shows the same check code, with the whole digest under it, on the TAG's page while the claim waits for the press and on the lot's page while the payment does; `tools/auctioneer.py` prints both. So the person holding the TAG can see that the chip signs what the website asked for before pressing BID. Firmware 12 first showed the whole digest on a page of its own every 3 seconds; it was readable but crowded on a 128×64 screen, so the TAG now shows the short code and leaves the full digest to the website. `tools/test_ethcore.py` checks the TAG's calldata digest against Python, and the three implementations (TAG C, Python, viem on the website) agree on the same claim and lot.

Bids keep the plain amount only. A live auction moves in seconds, and the amount and lot on the screen are the whole of what a bid signs (`Bid(lotId, amountWei)`).

## BIO: a second witness for the BID button

Every bid, claim and payment starts with a press of BID, so the press matters. The CPU reads the button in a 1 ms timer interrupt. From firmware 12, BIO core 0 watches the same pin as well (`tag/dabao/bio/bio_btn.c`): a 29-instruction program that samples PB4 (BIO pin 4) on the BIO's own 350 MHz clock, debounces it with the same press and release times as the CPU and pushes a press count into its FIFO.

The CPU still decides what a press is; nothing waits on the BIO. The main loop compares the two counts, and the heartbeat reports them (`bio=on biop=<presses> bioff=<disagreements>`). If they ever stay apart for half a second three times, the TAG stops the BIO core and hands the pin back to GPIO. The pin is only ever an input for the BIO: the program clears its direction bit before anything else, and the CPU's own reads of the pin are unchanged, because the GPIO input register reads the pad directly (`iox.sv`).

The program was simulated against a bouncing waveform before it went in (five presses in, five counts out, a 0.5 ms glitch ignored), and the boot check makes sure the core is running and has taken its settings before the TAG trusts it.

## MMU: the key in a vault

Firmware 13 is the same source as firmware 12, built with the SDK's `BAO_MMU` sandbox and [`tag/sdk/bao_mmu_vault.patch`](../tag/sdk). The auction code, the screens and the UART parser run in supervisor mode under an Sv32 page table. The key, the owner record and the hash engine sit in a vault (`tag/dabao/mside/vault.c`): machine-mode code behind `ecall`, with its memory in the machine region of SRAM.

The SDK's sandbox as it ships maps runtime storage, where the key lives, read-only for the application, so switching it on alone would not hide the key. The patch adds two things to the SDK: machine-mode services an application brings itself (`bao_mmu_app.h` and the `mside/` folder), and a vault range, the RRAM page at `0x60160000`, which is left out of the application's page table and of every service table except the SCE one the vault runs under. `bao_mmu_init` checks both before it turns the MMU on. The vault offers five calls: open the key and report the public key, sign a 32-byte digest, read and write the owner record, and run one Keccak permutation on the hash engine. The auction code can ask for a signature and never sees the key.

On TAG 1 ([logs](bench)):

- A probe build (`tag/sdk/vault_probe`) opens the wallet through the vault, prints the same address as before (`new=0`, `mmu=vault`), then reads `0x60160000` from app code. The chip stops it: `MMU: load page fault at 0x60160000, pc 0x6006e208, supervisor mode`.
- The vault firmware then bid, won a test lot and paid 0.002 ETH on Sepolia from TAG 1's own wallet ([transaction](https://sepolia.etherscan.io/tx/0xe7c9de603aaa22fd1bdf59b67c43880d192f6e064fd4ae4fd1bee13e27dab1dd)), and signed and saved a claim, all through the vault.

The first try halted at boot with a blank screen. Running the build in the SDK's emulator (`tag/sdk/emu_mmu.py`) showed why: the SDK has room for 20 page tables, and a vault table of its own was one too many. The vault now shares the SCE table.

What it does not cover: the vault keeps the key secret, but the press check and the spending limit are still in the auction code, so a bug there could ask the vault for a signature it should not make; moving both into the vault is the next step. And the BIO cores are bus masters outside the CPU's MMU, which supervisor code can program.

## TRNG

The wallet key is made on the chip the first time the firmware runs: 512 bits from the TRNG, hashed to 256 bits and retried until it is a valid secp256k1 key (`wallet.c`, `make_key`). It is never typed in, imported or sent anywhere.

## RRAM

RRAM is the chip's non-volatile memory, on the same die, so the key never crosses a pin.

| Address | What | Checked by |
| --- | --- | --- |
| `0x60160000` (`RRAM_USER_BASE`) | wallet record: magic, key, check bytes | magic and the first 8 bytes of a Keccak of the record; read back after writing |
| `0x60160100` | owner record: name, limit, claim nonce, check bytes | magic and check bytes; read back after writing |

The key is stored as it is, not derived from the chip's factory secrets. So it stays the same across reflashes of new firmware, even on the early A0 chips whose derived keys change on every flash: both TAG wallets have kept their address from firmware 9 to the latest.

Every bid passes `bid_cap()`, the lower of the owner's limit from RRAM and the firmware's fixed cap. A bid over it is refused on the chip and never signed, whatever the gateway asks for.

## What we don't claim

- **The key is not in hardware-protected storage.** Both Dabaos are developer devices: their first self-built firmware erased the factory secrets, as it does on every Dabao. Anyone who can press PROG and RESET can load other firmware, and that firmware can read user RRAM, key included. "The key never leaves the chip" holds for the firmware in this repo, which never sends it anywhere, not against someone who reflashes the board. The Baochip's key slots and boot-time secrets could close that gap; they are not reachable from the C SDK today.
- **The vault does not judge what it signs.** In firmware 13 a memory bug in the auction code can no longer read the key, but it could still ask the vault to sign; the BID press and the spending limit are checked outside the vault for now. In firmware 12 everything runs in one program in machine mode.
- **We did not inspect our own dies.** That needs IRIS.
- **The Baochip is mostly open, not fully open.** Baochip lists the closed blocks: the AXI bus fabric, USB PHY, PLL, regulators and pads.

## Not used yet, and how they would fit

- **Security sensors.** The sensor interrupt (IRQ 15) could stop all signing until the TAG restarts. The C SDK has no driver for the sensor block, and the SDK documents that a stray access in the security region can count as tampering and stop a chip from ever booting again, so we did not write one by hand.

## Checking it yourself

| Claim | How to check |
| --- | --- |
| the firmware on a TAG is this repo | build `tag/dabao` with the pinned SDK and compare the UF2's SHA-256 with the CI summary of the same commit |
| signatures come from the TAG's own key | `tools/settle.py` recovers the signer of every bid and claim; the contract does the same with `ecrecover` |
| the engine agrees with software | the boot self-test and its `CHIP` line, and `tools/test_ethcore.py`, which runs the TAG's C code against `eth-account` |
| the TAG signs what the website asked for | compare the check code on the TAG's screen with the one on the website before pressing BID |
| the auction code cannot read the key | flash `tag/sdk/vault_probe` and watch the XIAO's USB for the `load page fault at 0x60160000`; our run is in [bench](bench) |
| the BIO saw every press | `biop=` and `bioff=` in the TAG's heartbeat |
| the boot chain is the official one | boot1's `audit` command, before the first flash of a board |
