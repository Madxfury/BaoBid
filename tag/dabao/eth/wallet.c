/* See wallet.h. */
#include "bao.h"
#include "hardware/rram.h"
#include "hardware/trng.h"
#include "hardware/sign.h"
#include "ethcore.h"
#include "wallet.h"
#ifdef BAO_MMU
#include "bao_mmu_app.h"
#endif

#define KEY_ADDR   RRAM_USER_BASE
#define KEY_MAGIC  "BAOBIDK1"

/* 48 bytes in RRAM: magic, key, first 8 bytes of keccak(magic || key) */
struct key_rec { uint8_t magic[8]; uint8_t key[32]; uint8_t check[8]; };

/*
 * Built three ways:
 *   plain firmware        all of it: the key is read, made and used here;
 *   BAO_MMU, machine side the key half only (key_open, key_sign), inside
 *                         mside/vault.c, whose RRAM page supervisor code
 *                         has no mapping for;
 *   BAO_MMU, supervisor   the public half only: wallet_init and
 *                         wallet_sign ask the vault (bao_mmu_app.h).
 */
#if !defined(BAO_MMU) || defined(BAO_MMU_MACHINE_SIDE)
#define WALLET_HOLDS_KEY 1
#endif

static uint8_t pub[64];
#ifndef BAO_MMU_MACHINE_SIDE
static uint8_t addr[20];
static char    addr_text[43];
static int     ready;
#endif

#ifdef WALLET_HOLDS_KEY
static uint8_t priv[32];
static int     key_ready;

static void rec_check(const struct key_rec *r, uint8_t out[8])
{
    uint8_t h[32];
    keccak256((const uint8_t *)r, 40, h);
    for (int i = 0; i < 8; i++) out[i] = h[i];
}

static int bytes_eq(const uint8_t *a, const uint8_t *b, uint32_t n)
{
    uint8_t d = 0;
    for (uint32_t i = 0; i < n; i++) d |= (uint8_t)(a[i] ^ b[i]);
    return d == 0;
}

static void wipe(void *p, uint32_t n)
{
    volatile uint8_t *v = (volatile uint8_t *)p;
    while (n--) *v++ = 0;
}

/* A fresh key: 512 TRNG bits through Keccak, retried until it is a valid
 * secp256k1 key (1 to n minus 1; ecdsa_public_key checks it). */
static int make_key(struct key_rec *r)
{
    for (int tries = 0; tries < 8; tries++) {
        uint32_t w[16];
        if (trng_generate(w, 16) != 0) return WALLET_ERR_RNG;
        uint32_t ored = 0, anded = 0xFFFFFFFFu;
        for (int i = 0; i < 16; i++) { ored |= w[i]; anded &= w[i]; }
        if (ored == 0 || anded == 0xFFFFFFFFu) { wipe(w, sizeof(w)); return WALLET_ERR_RNG; }
        keccak256((const uint8_t *)w, sizeof(w), r->key);
        wipe(w, sizeof(w));
        if (ecdsa_public_key(PKE_SECP256K1, r->key, pub) == SIGN_OK) {
            for (int i = 0; i < 8; i++) r->magic[i] = (uint8_t)KEY_MAGIC[i];
            rec_check(r, r->check);
            return WALLET_OK;
        }
    }
    return WALLET_ERR_RNG;
}

/* Reads the key from RRAM, or makes and saves one if there is none; fills
 * pub and runs the sign-and-verify self-test. */
static int key_open(int *created, uint32_t *sign_ms)
{
    struct key_rec r;
    *created = 0;
    *sign_ms = 0;
    key_ready = 0;

    rram_read(KEY_ADDR, (uint8_t *)&r, sizeof(r));
    if (bytes_eq(r.magic, (const uint8_t *)KEY_MAGIC, 8)) {
        uint8_t c[8];
        rec_check(&r, c);
        if (!bytes_eq(c, r.check, 8) ||
            ecdsa_public_key(PKE_SECP256K1, r.key, pub) != SIGN_OK) {
            wipe(&r, sizeof(r));
            return WALLET_ERR_BAD;
        }
    } else {
        trng_init();
        int rc = make_key(&r);
        if (rc != WALLET_OK) { wipe(&r, sizeof(r)); return rc; }
        if (rram_write(KEY_ADDR, (const uint8_t *)&r, sizeof(r)) != 0) { wipe(&r, sizeof(r)); return WALLET_ERR_SAVE; }
        struct key_rec back;
        rram_read(KEY_ADDR, (uint8_t *)&back, sizeof(back));
        int same = bytes_eq((const uint8_t *)&back, (const uint8_t *)&r, sizeof(r));
        wipe(&back, sizeof(back));
        if (!same) { wipe(&r, sizeof(r)); return WALLET_ERR_SAVE; }
        *created = 1;
    }
    for (int i = 0; i < 32; i++) priv[i] = r.key[i];
    wipe(&r, sizeof(r));

    /* self test: sign a digest and check it with the public key */
    uint8_t d[32], sig[64];
    keccak256((const uint8_t *)"BaoBid wallet self test", 23, d);
    uint64_t t0 = millis();
    if (ecdsa_sign_hash(PKE_SECP256K1, priv, SIGN_SHA256, d, 32, sig) != SIGN_OK) return WALLET_ERR_SIGN;
    *sign_ms = (uint32_t)(millis() - t0);
    eth_low_s(sig);
    if (ecdsa_verify_hash(PKE_SECP256K1, pub, d, 32, sig) != SIGN_OK) return WALLET_ERR_SIGN;
    key_ready = 1;
    return WALLET_OK;
}

static int key_sign(const uint8_t digest[32], uint8_t sig[64])
{
    if (!key_ready) return WALLET_ERR_BAD;
    if (ecdsa_sign_hash(PKE_SECP256K1, priv, SIGN_SHA256, digest, 32, sig) != SIGN_OK) return WALLET_ERR_SIGN;
    eth_low_s(sig);
    return WALLET_OK;
}
#endif /* WALLET_HOLDS_KEY */

#ifndef BAO_MMU_MACHINE_SIDE
int wallet_init(int *created, uint32_t *sign_ms)
{
    ready = 0;
#ifdef BAO_MMU
    struct vault_info info = { 0, 0, 0 };
    vault_open(pub, &info);
    *created = (int)info.created;
    *sign_ms = info.sign_ms;
    int rc = info.rc;
#else
    int rc = key_open(created, sign_ms);
#endif
    if (rc != WALLET_OK) return rc;
    eth_address(pub, addr);
    eth_address_text(addr, addr_text);
    ready = 1;
    return WALLET_OK;
}

int wallet_ready(void) { return ready; }
const uint8_t *wallet_address(void) { return addr; }
const char *wallet_address_text(void) { return addr_text; }

int wallet_sign(const uint8_t digest[32], uint8_t sig[64])
{
    if (!ready) return WALLET_ERR_BAD;
#ifdef BAO_MMU
    return (int)vault_sign(digest, sig);
#else
    return key_sign(digest, sig);
#endif
}
#endif /* !BAO_MMU_MACHINE_SIDE */
