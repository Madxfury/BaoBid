/*
 * BaoBid TAG: Keccak-f[1600] on the Baochip-1x hash engine.
 *
 * The SCE hash engine ("combohash") has a SHA3 function (code 6). In the
 * published RTL (crypto_top/rtl/combohasha.sv and
 * crypto_hash/rtl/hashcore_sha3.sv) it is the bare Keccak-f[1600]
 * permutation: it loads the 50-word state from the MSG segment, runs the
 * 24 rounds and writes the state to the HOUT segment. It pads nothing,
 * so Ethereum's Keccak-256 (padding 0x01 .. 0x80, rate 136) runs here:
 * the sponge stays in ethcore.c, every permutation runs on the engine.
 *
 * Two things the RTL shows that a driver has to do itself:
 *
 *  - The core reads its tables from the engine's own RAM: the rho/pi
 *    table (RAMSEG_SHA3_P0, words 370 to 379) and the 24 round constants
 *    (RAMSEG_SHA3_P1, words 380 to 427), each 64-bit entry high word
 *    first. Only HASH_FUNC_INIT fills that RAM, from SCE RAM words 0 to
 *    427. The SDK's SHA-2 driver writes words 0 to 247 only, and every
 *    PKE call zeroes SCE RAM, so this file writes both tables and runs
 *    INIT before each permutation.
 *  - A 64-bit lane i of the state is word 2i (high half) and word 2i+1
 *    (low half), with no byte reversal (OPT3 = 0). The word order was
 *    first measured on an A0 board by debjit-bw/dabao-hardware-experiments.
 *
 * Nothing is trusted blindly: keccak_hw_init() checks the engine against
 * the software permutation and against fixed Keccak-256 answers, and
 * only then points eth_keccakf here. If the engine ever stops answering,
 * the permutation is redone in software and software is used from then on.
 *
 * Built into main.c (#include), like the other files of this firmware.
 */
#include "hardware/regs/addressmap.h"
#include "hardware/regs/sce.h"

/*
 * Three ways this file is built:
 *   plain firmware         everything here, the engine driven directly;
 *   BAO_MMU, supervisor    the self-test and the switch, with each
 *                          permutation an ecall to the vault (vault_keccakf),
 *                          because supervisor code cannot reach the SCE;
 *   BAO_MMU, machine side  only the engine driver (KHW_ENGINE_ONLY), built
 *                          into mside/vault.c.
 */
#if !defined(BAO_MMU) || defined(BAO_MMU_MACHINE_SIDE)
#define KHW_DRIVES_ENGINE 1
#endif

#define KHW_FUNC_SHA3     0x06u        /* hash_pkg.sv HF_SHA3 */
#define KHW_P0_WORD       370u         /* hash_pkg.sv RAMSEG_SHA3_P0 */
#define KHW_P1_WORD       380u         /* hash_pkg.sv RAMSEG_SHA3_P1 */
#define KHW_POLL_MAX      200000u      /* a permutation takes a few hundred engine cycles */

enum { KHW_SOFT = 0, KHW_ON = 1, KHW_MISMATCH = 2, KHW_TIMEOUT = 3 };

#ifdef KHW_DRIVES_ENGINE

/* One rho/pi table entry: ten 6-bit fields, the first in bits 59..54
 * (hashcore_sha3.sv, the initial values of ramdat[50..54]). */
#define KHW_P0(a, b, c, d, e, f, g, h, i, j) \
    (((uint64_t)(a) << 54) | ((uint64_t)(b) << 48) | ((uint64_t)(c) << 42) | \
     ((uint64_t)(d) << 36) | ((uint64_t)(e) << 30) | ((uint64_t)(f) << 24) | \
     ((uint64_t)(g) << 18) | ((uint64_t)(h) << 12) | ((uint64_t)(i) << 6) | (uint64_t)(j))

static const uint64_t khw_p0[5] = {
    KHW_P0(0, 8, 11, 19, 22,  0, 36,  3, 41, 18),
    KHW_P0(2, 5, 13, 16, 24,  1, 44, 10, 45,  2),
    KHW_P0(4, 7, 10, 18, 21, 62,  6, 43, 15, 61),
    KHW_P0(1, 9, 12, 15, 23, 28, 55, 25, 21, 56),
    KHW_P0(3, 6, 14, 17, 20, 27, 20, 39,  8, 14),
};

static const uint64_t khw_rc[24] = {
    0x0000000000000001ULL, 0x0000000000008082ULL, 0x800000000000808AULL, 0x8000000080008000ULL,
    0x000000000000808BULL, 0x0000000080000001ULL, 0x8000000080008081ULL, 0x8000000000008009ULL,
    0x000000000000008AULL, 0x0000000000000088ULL, 0x0000000080008009ULL, 0x000000008000000AULL,
    0x000000008000808BULL, 0x800000000000008BULL, 0x8000000000008089ULL, 0x8000000000008003ULL,
    0x8000000000008002ULL, 0x8000000000000080ULL, 0x000000000000800AULL, 0x800000008000000AULL,
    0x8000000080008081ULL, 0x8000000000008080ULL, 0x0000000080000001ULL, 0x8000000080008008ULL };

static int khw_run(uint32_t func)
{
    HASH_OPT1 = 0;
    HASH_OPT2 = 0;
    HASH_OPT3 = 0;                         /* no byte reversal */
    for (uint32_t i = 0; i < 8; i++) HASH_SEGPTR(i) = 0;
    HASH_CRFUNC = func;
    HASH_FR = 0x7F;
    memory_fence();
    HASH_AR = 0x5A;
    memory_fence();
    uint32_t n = 0;
    while (!(HASH_FR & 0x01)) {
        if (++n > KHW_POLL_MAX) return -1;
    }
    HASH_FR = 0x7F;
    memory_fence();
    return 0;
}

/* Clock the engine, put the SHA3 tables where INIT reads them, run INIT. */
static int khw_load_tables(void)
{
    SCE_SCEMODE = 0;                       /* segment rules off: the CPU writes SCE RAM */
    SCE_SUBCLKEN |= SCE_CLK_HASH;
    memory_fence();
    for (uint32_t i = 0; i < 5; i++) {
        HASH_LKEY_BUF[KHW_P0_WORD + 2 * i]     = (uint32_t)(khw_p0[i] >> 32);
        HASH_LKEY_BUF[KHW_P0_WORD + 2 * i + 1] = (uint32_t)khw_p0[i];
    }
    for (uint32_t i = 0; i < 24; i++) {
        HASH_LKEY_BUF[KHW_P1_WORD + 2 * i]     = (uint32_t)(khw_rc[i] >> 32);
        HASH_LKEY_BUF[KHW_P1_WORD + 2 * i + 1] = (uint32_t)khw_rc[i];
    }
    return khw_run(HASH_FUNC_INIT);
}

/* One permutation on the engine. 0 = done, -1 = the engine did not finish. */
static int khw_permute(uint64_t st[25])
{
    if (khw_load_tables() != 0) return -1;
    for (uint32_t i = 0; i < 25; i++) {
        HASH_MSG_BUF[2 * i]     = (uint32_t)(st[i] >> 32);
        HASH_MSG_BUF[2 * i + 1] = (uint32_t)st[i];
    }
    if (khw_run(KHW_FUNC_SHA3) != 0) return -1;
    for (uint32_t i = 0; i < 25; i++)
        st[i] = ((uint64_t)HASH_OUT_BUF[2 * i] << 32) | HASH_OUT_BUF[2 * i + 1];
    return 0;
}
#else
/* MMU build, supervisor side: the vault runs the engine (mside/vault.c). */
static int khw_permute(uint64_t st[25])
{
    return vault_keccakf(st) == 0 ? 0 : -1;
}
#endif

#ifndef KHW_ENGINE_ONLY
static int      khw_status = KHW_SOFT;
static uint32_t khw_checks_ok, khw_checks;   /* self-test result */
static uint32_t khw_hw_us, khw_sw_us;        /* one keccak256 of 64 bytes, averaged over KHW_BENCH */
#define KHW_BENCH 50

static inline uint32_t khw_cycles(void)
{
    uint32_t c;
    __asm__ volatile ("csrr %0, " BAO_CSR_CYCLE : "=r"(c));   /* cycle in the MMU build, mcycle otherwise */
    return c;
}

/* What eth_keccakf points at once the self-test passed. */
static void khw_keccakf(uint64_t st[25])
{
    uint64_t keep[25];
    for (int i = 0; i < 25; i++) keep[i] = st[i];
    if (khw_permute(st) == 0) return;
    /* the engine stopped answering: software, now and from now on */
    khw_status = KHW_TIMEOUT;
    eth_keccakf = eth_keccakf_soft;
    for (int i = 0; i < 25; i++) st[i] = keep[i];
    eth_keccakf_soft(st);
}

static uint32_t khw_rng;
static void khw_fill(uint8_t *b, uint32_t n)
{
    for (uint32_t i = 0; i < n; i++) {
        khw_rng ^= khw_rng << 13; khw_rng ^= khw_rng >> 17; khw_rng ^= khw_rng << 5;
        b[i] = (uint8_t)khw_rng;
    }
}

static int khw_same(const uint8_t *a, const uint8_t *b, uint32_t n)
{
    uint8_t d = 0;
    for (uint32_t i = 0; i < n; i++) d |= a[i] ^ b[i];
    return d == 0;
}

/* keccak256 with a chosen permutation */
static void khw_hash(void (*f)(uint64_t *), const uint8_t *in, uint32_t n, uint8_t out[32])
{
    void (*was)(uint64_t *) = eth_keccakf;
    eth_keccakf = f;
    keccak256(in, n, out);
    eth_keccakf = was;
}

/*
 * Check the engine and switch it on if every check passes. Returns
 * KHW_ON, KHW_MISMATCH or KHW_TIMEOUT; anything but KHW_ON leaves the
 * software permutation in place.
 */
static int keccak_hw_init(void)
{
    static const uint32_t lens[] = { 0, 1, 20, 31, 32, 33, 55, 56, 63, 64, 65, 66, 100,
                                     119, 120, 135, 136, 137, 200, 271, 272, 273, 300 };
    /* keccak256("") and keccak256("abc"), the Ethereum values */
    static const uint8_t k_empty[32] = {
        0xc5,0xd2,0x46,0x01,0x86,0xf7,0x23,0x3c,0x92,0x7e,0x7d,0xb2,0xdc,0xc7,0x03,0xc0,
        0xe5,0x00,0xb6,0x53,0xca,0x82,0x27,0x3b,0x7b,0xfa,0xd8,0x04,0x5d,0x85,0xa4,0x70 };
    static const uint8_t k_abc[32] = {
        0x4e,0x03,0x65,0x7a,0xea,0x45,0xa9,0x4f,0xc7,0xd4,0x7b,0xa8,0x26,0xc8,0xd6,0x67,
        0xc0,0xd1,0xe6,0xe3,0x3a,0x64,0xa0,0x36,0xec,0x44,0xf5,0x8f,0xa1,0x2d,0x6c,0x45 };
    uint8_t buf[300], a[32], b[32];
    uint32_t ok = 0, total = 0;

    eth_keccakf = eth_keccakf_soft;
    khw_status = KHW_SOFT;

    /* 1. the permutation of the all-zero state, lane by lane */
    uint64_t z[25] = { 0 }, zs[25] = { 0 };
    if (khw_permute(z) != 0) { khw_status = KHW_TIMEOUT; khw_checks = 1; khw_checks_ok = 0; return khw_status; }
    eth_keccakf_soft(zs);
    total++;
    if (khw_same((const uint8_t *)z, (const uint8_t *)zs, sizeof(z)) && z[0] == 0xF1258F7940E1DDE7ULL) ok++;

    /* 2. fixed answers */
    total++; khw_hash(khw_keccakf, (const uint8_t *)"", 0, a);    if (khw_same(a, k_empty, 32)) ok++;
    total++; khw_hash(khw_keccakf, (const uint8_t *)"abc", 3, a); if (khw_same(a, k_abc, 32)) ok++;

    /* 3. engine against software, at every length that matters to the sponge */
    khw_rng = 0x5CE5EED1u;
    for (uint32_t i = 0; i < sizeof(lens) / sizeof(lens[0]); i++) {
        khw_fill(buf, lens[i]);
        khw_hash(khw_keccakf, buf, lens[i], a);
        khw_hash(eth_keccakf_soft, buf, lens[i], b);
        total++;
        if (khw_same(a, b, 32)) ok++;
    }
    khw_checks = total;
    khw_checks_ok = ok;
    if (khw_status == KHW_TIMEOUT) { eth_keccakf = eth_keccakf_soft; return khw_status; }
    if (ok != total) { khw_status = KHW_MISMATCH; eth_keccakf = eth_keccakf_soft; return khw_status; }

    /* 4. how long a 64-byte keccak256 takes each way (shown on ADDR) */
    uint32_t per_us = cycles_per_us();
    khw_fill(buf, 64);
    uint32_t t0 = khw_cycles();
    for (int i = 0; i < KHW_BENCH; i++) khw_hash(khw_keccakf, buf, 64, a);
    uint32_t t1 = khw_cycles();
    for (int i = 0; i < KHW_BENCH; i++) khw_hash(eth_keccakf_soft, buf, 64, b);
    uint32_t t2 = khw_cycles();
    if (per_us == 0) per_us = 1;
    khw_hw_us = (t1 - t0) / per_us / KHW_BENCH;
    khw_sw_us = (t2 - t1) / per_us / KHW_BENCH;
    if (khw_status != KHW_SOFT) { eth_keccakf = eth_keccakf_soft; return khw_status; }

    khw_status = KHW_ON;
    eth_keccakf = khw_keccakf;
    return khw_status;
}

static const char *keccak_hw_name(void)
{
    switch (khw_status) {
    case KHW_ON:       return "hw";
    case KHW_MISMATCH: return "sw-mismatch";
    case KHW_TIMEOUT:  return "sw-timeout";
    default:           return "sw";
    }
}
#endif /* KHW_ENGINE_ONLY */
