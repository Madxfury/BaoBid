/*
 * mside/vault.c: the TAG's vault, for the BAO_MMU build only.
 *
 * Compiled by the SDK as a machine mode object (msvc_app_vault.o): its
 * code runs in machine mode behind an ecall, and its data, the private key
 * included, lives in the machine region of SRAM, which the supervisor page
 * table does not map. It runs under the VAULT page table, the only table
 * that maps the RRAM page holding the key record (0x60160000) and the
 * owner record (0x60160100). See bao_mmu_app.h for the services.
 *
 * The auction code, the UART parser and the screens run in supervisor
 * mode: a bug there can ask the vault for a signature, but cannot read the
 * key, from RRAM or from the vault's memory. Any try ends in a page fault.
 *
 * Built only by the BAO_MMU build (bao_flash.sh compiles mside/ there);
 * the plain build never sees this folder.
 */
/* As in the SDK's own machine mode code (bao_mmu.c): rram_write here is the
 * machine mode driver itself. The vault's page table is the guard: it maps
 * nothing writable in RRAM but runtime storage. */
#define RRAM_DRIVER_IMPL
#include "bao.h"
#include "hardware/rram.h"
#include "bao_mmu_app.h"

/* The vault keeps its own copy of the Ethereum code, renamed so it does
 * not clash with the supervisor's. */
#define keccak256            vlt_keccak256
#define eth_keccakf          vlt_eth_keccakf
#define eth_keccakf_soft     vlt_eth_keccakf_soft
#define eth_address          vlt_eth_address
#define eth_address_text     vlt_eth_address_text
#define eth_bid_digest       vlt_eth_bid_digest
#define eth_claim_digest     vlt_eth_claim_digest
#define eth_pay_tx_digest    vlt_eth_pay_tx_digest
#define eth_calldata_digest  vlt_eth_calldata_digest
#define eth_low_s            vlt_eth_low_s
#define wallet_init          vlt_wallet_init
#define wallet_ready         vlt_wallet_ready
#define wallet_address       vlt_wallet_address
#define wallet_address_text  vlt_wallet_address_text
#define wallet_sign          vlt_wallet_sign
#include "../eth/ethcore.c"
#include "../eth/wallet.c"

#define KHW_ENGINE_ONLY 1
#include "../eth/keccak_hw.c"

#define OWNER_ADDR (RRAM_USER_BASE + 0x100u)

uint32_t vault_open(uint8_t pub_out[64], struct vault_info *info)
{
    int created = 0;
    uint32_t ms = 0;
    int rc = key_open(&created, &ms);
    info->rc = rc;
    info->created = (uint32_t)created;
    info->sign_ms = ms;
    for (int i = 0; i < 64; i++) pub_out[i] = rc == WALLET_OK ? pub[i] : 0;
    return (uint32_t)rc;
}

uint32_t vault_sign(const uint8_t digest[32], uint8_t sig[64])
{
    uint8_t d[32], s[64];
    for (int i = 0; i < 32; i++) d[i] = digest[i];
    int rc = key_sign(d, s);
    for (int i = 0; i < 64; i++) sig[i] = rc == WALLET_OK ? s[i] : 0;
    wipe(s, sizeof(s));
    return (uint32_t)rc;
}

uint32_t vault_owner_read(struct vault_owner *out)
{
    struct vault_owner r;
    rram_read(OWNER_ADDR, (uint8_t *)&r, sizeof(r));
    *out = r;
    return 0;
}

uint32_t vault_owner_write(const struct vault_owner *in)
{
    struct vault_owner r = *in, back;
    if (rram_write(OWNER_ADDR, (const uint8_t *)&r, sizeof(r)) != 0) return 1;
    rram_read(OWNER_ADDR, (uint8_t *)&back, sizeof(back));
    return bytes_eq((const uint8_t *)&r, (const uint8_t *)&back, sizeof(r)) ? 0 : 1;
}

uint32_t vault_keccakf(uint64_t st[25])
{
    uint64_t s[25];
    for (int i = 0; i < 25; i++) s[i] = st[i];
    if (khw_permute(s) != 0) return 1;
    for (int i = 0; i < 25; i++) st[i] = s[i];
    return 0;
}
