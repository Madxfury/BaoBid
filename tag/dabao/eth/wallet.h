/*
 * BaoBid TAG wallet: the Dabao's own Ethereum key.
 *
 * The key is made on the chip from the TRNG the first time the firmware
 * runs, and kept in RRAM at RRAM_USER_BASE, which is outside the firmware
 * image (0x60060000 to 0x60160000), so reflashing the TAG keeps the same
 * key and address. Every signature is made by the chip's PKE (secp256k1,
 * RFC 6979 nonce) and given low s (EIP-2).
 */
#ifndef BAOBID_WALLET_H
#define BAOBID_WALLET_H
#include <stdint.h>

#define WALLET_OK        0
#define WALLET_ERR_RNG  (-10)   /* TRNG failed */
#define WALLET_ERR_SAVE (-11)   /* RRAM write or read-back failed */
#define WALLET_ERR_BAD  (-12)   /* a key record is there but its check fails: never overwritten */
#define WALLET_ERR_SIGN (-13)   /* the self test signature did not verify */

/* Load the key, or make and save one if there is none. *created = 1 when
 * this boot made it. sign_ms = how long one signature took. */
int wallet_init(int *created, uint32_t *sign_ms);
int wallet_ready(void);
const uint8_t *wallet_address(void);       /* 20 bytes */
const char *wallet_address_text(void);     /* "0x" + EIP-55 hex */
/* sig = r || s (64 bytes, low s) over a 32-byte digest */
int wallet_sign(const uint8_t digest[32], uint8_t sig[64]);
#endif
