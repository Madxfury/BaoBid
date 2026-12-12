/*
 * bao_mmu_app.h: the TAG's own machine mode services, for the BAO_MMU build.
 *
 * With BAO_MMU=1 the TAG firmware runs in supervisor mode under the SDK's
 * Sv32 page table, and the wallet moves into a vault: machine mode code in
 * mside/vault.c that alone can read the RRAM page holding the key and the
 * owner record. The auction code asks the vault to sign a digest and gets
 * the signature back; it never sees the key. (Needs the SDK patch in
 * tag/sdk/, which adds the app services hook and the VAULT group.)
 *
 * Each line: X(name, group, read pointers, written pointers, byte lengths,
 * word counts), as in the SDK's bao_mmu_services.h. Only macros and, for C,
 * declarations: the SDK's assembler stubs include this file too.
 */
#ifndef BAOBID_MMU_APP_H
#define BAOBID_MMU_APP_H

/* The vault: RRAM_USER_BASE's first page, wallet record at +0 and owner
 * record at +0x100 (the same addresses as in the plain build, so a TAG
 * keeps its wallet and owner across the switch). */
#define BAO_MMU_VAULT_START 0x60160000u
#define BAO_MMU_VAULT_END   0x60161000u

#define BAO_MMU_APP_SERVICES(X)                                         \
    X(vault_open,         VAULT, 0x00, 0x03, 0x00, 0x00)                \
    X(vault_sign,         VAULT, 0x01, 0x02, 0x00, 0x00)                \
    X(vault_owner_read,   VAULT, 0x00, 0x01, 0x00, 0x00)                \
    X(vault_owner_write,  VAULT, 0x01, 0x00, 0x00, 0x00)                \
    X(vault_keccakf,      VAULT, 0x01, 0x01, 0x00, 0x00)

#ifdef BAO_MMU_MACHINE_SIDE
#define vault_open          bao_m_vault_open
#define vault_sign          bao_m_vault_sign
#define vault_owner_read    bao_m_vault_owner_read
#define vault_owner_write   bao_m_vault_owner_write
#define vault_keccakf       bao_m_vault_keccakf
#endif

#ifndef __ASSEMBLER__
#include <stdint.h>

/* What vault_open reports besides the public key. */
struct vault_info {
    int32_t  rc;         /* WALLET_OK or a WALLET_ERR_* (wallet.h) */
    uint32_t created;    /* 1 when this boot made the key */
    uint32_t sign_ms;    /* the self-test signature on the PKE */
};

/* The owner record, as it sits in RRAM (40 bytes). */
struct vault_owner {
    uint8_t  magic[8];   /* "BAOBIDO1" */
    uint32_t nonce;
    uint32_t limit;
    char     name[16];
    uint8_t  check[8];   /* first 8 bytes of keccak of the 32 bytes before */
};

/* Reads (or at first boot makes and saves) the key, writes the public key
 * (x || y, 64 bytes) and runs the sign-and-verify self-test. */
uint32_t vault_open(uint8_t pub[64], struct vault_info *info);
/* r || s (low s) over a 32-byte digest; 0 or a WALLET_ERR_*. */
uint32_t vault_sign(const uint8_t digest[32], uint8_t sig[64]);
/* The owner record as stored, whatever it holds; the caller checks it. */
uint32_t vault_owner_read(struct vault_owner *out);
/* Saves and reads back an owner record; 0 when it reads back the same. */
uint32_t vault_owner_write(const struct vault_owner *in);
/* One Keccak-f[1600] on the hash engine; 0 or 1 on a timeout. */
uint32_t vault_keccakf(uint64_t st[25]);
#endif

#endif
