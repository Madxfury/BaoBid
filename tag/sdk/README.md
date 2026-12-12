# SDK patch: the key in an MMU vault

`bao_mmu_vault.patch` applies to the pinned Dabao C SDK (`SDK_COMMIT` in `.github/workflows/ci.yml`) and changes only its `BAO_MMU` sandbox build. A plain build gives the same bytes with or without it.

What it adds to the SDK:

- **App services.** An application can add machine-mode services of its own: `bao_mmu_app.h` in its folder lists them (same format as `src/mmu/bao_mmu_services.h`), and the C files in its `mside/` folder are compiled as machine-mode objects, so their data lands in the machine region of SRAM that supervisor code has no mapping for.
- **A vault group.** The vault services run under the SDK's SCE page table, which then also maps the RRAM controller and all of runtime storage. If `bao_mmu_app.h` names `BAO_MMU_VAULT_START` and `BAO_MMU_VAULT_END`, those RRAM pages are left out of the supervisor table and every other service table, and `bao_mmu_init` checks that before it switches the MMU on. The SCE drivers that share the table are SDK code, and every pointer the application hands them is checked against the supervisor table, which never maps the vault. (A table of its own does not fit: the SDK has room for 20 page tables, and one more group ran it out at boot.)

For BaoBid the vault is the first page of `RRAM_USER_BASE` (0x60160000), which holds the wallet record and the owner record, and the services are `vault_open`, `vault_sign`, `vault_owner_read`, `vault_owner_write` and `vault_keccakf` (`tag/dabao/mside/vault.c`). The auction code runs in supervisor mode and can ask for a signature, but cannot read the key: not from RRAM and not from the vault's memory.

## Build

```sh
cd dabao-sdk
git apply ../BaoBid/tag/sdk/bao_mmu_vault.patch
BAO_MMU=1 ./bao_flash.sh build baobid_tag          # examples/baobid_tag -> BaoBid/tag/dabao

ln -s ../../BaoBid/tag/sdk/vault_probe examples/baobid_probe
BAO_MMU=1 ./bao_flash.sh build baobid_probe        # the proof build, bench only
```

## Emulator check

`emu_mmu.py` runs a sandbox build under the SDK's emulator (`tools/emu`, needs `unicorn` and `pyelftools`), with the ecalls and faults delivered to the firmware's own trap handler. It is how the first FW 13 halt was found (`MMU: out of page tables`). With a test key record preloaded it shows the probe build reaching every boot step and ending in the load page fault:

```sh
RRAM_BIN=rram.bin python3 emu_mmu.py dabao-sdk/tools/emu build/baobid_probe.elf 200000000
```

The emulator does not model the PKE, so the wallet self-test fails there (`ERR wallet 13`) for the plain firmware 12 build as well; the signature itself is checked on the bench.

## Bench check

Done on TAG 1 on 2026-12-12; the logs are in [docs/bench](../../docs/bench).

1. Flash the probe build (`vault_probe/`, the TAG firmware with `VAULT_PROBE` on). After `ADDR` and `CHIP` it prints `VAULTPROBE app code reads the key page 0x60160000 now`, the read faults, and the SDK prints a `load page fault` line with that address and halts. The XIAO echoes every Dabao line on its USB port (`D> ...`). `VAULTPROBE FAIL` would mean the page is readable. The probe never writes anything, so the wallet and owner record are untouched; flash the vault build after it.
2. Flash the vault build: the `CHIP` line ends `mmu=vault`, `ADDR` shows the same wallet with `new=0`, and `selftest`, a claim and a payment pass as before.

What it does not stop: the BIO cores are bus masters that the CPU's MMU does not cover, and supervisor code can program them. Closing that needs the BIO's own access filter set from machine mode.
