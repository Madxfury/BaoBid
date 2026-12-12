/* See ethcore.h. Keccak-f[1600] after the compact form of tiny_sha3. */
#include "ethcore.h"

static const uint64_t RC[24] = {
    0x0000000000000001ULL, 0x0000000000008082ULL, 0x800000000000808AULL, 0x8000000080008000ULL,
    0x000000000000808BULL, 0x0000000080000001ULL, 0x8000000080008081ULL, 0x8000000000008009ULL,
    0x000000000000008AULL, 0x0000000000000088ULL, 0x0000000080008009ULL, 0x000000008000000AULL,
    0x000000008000808BULL, 0x800000000000008BULL, 0x8000000000008089ULL, 0x8000000000008003ULL,
    0x8000000000008002ULL, 0x8000000000000080ULL, 0x000000000000800AULL, 0x800000008000000AULL,
    0x8000000080008081ULL, 0x8000000000008080ULL, 0x0000000080000001ULL, 0x8000000080008008ULL };
static const uint8_t ROTC[24] = { 1,3,6,10,15,21,28,36,45,55,2,14,27,41,56,8,25,43,62,18,39,61,20,44 };
static const uint8_t PILN[24] = { 10,7,11,17,18,3,5,16,8,21,24,4,15,23,19,13,12,2,20,14,22,9,6,1 };
#define ROTL64(x, y) (((x) << (y)) | ((x) >> (64 - (y))))

void eth_keccakf_soft(uint64_t st[25])
{
    for (int r = 0; r < 24; r++) {
        uint64_t bc[5], t;
        for (int i = 0; i < 5; i++) bc[i] = st[i] ^ st[i + 5] ^ st[i + 10] ^ st[i + 15] ^ st[i + 20];
        for (int i = 0; i < 5; i++) {
            t = bc[(i + 4) % 5] ^ ROTL64(bc[(i + 1) % 5], 1);
            for (int j = 0; j < 25; j += 5) st[j + i] ^= t;
        }
        t = st[1];
        for (int i = 0; i < 24; i++) { int j = PILN[i]; bc[0] = st[j]; st[j] = ROTL64(t, ROTC[i]); t = bc[0]; }
        for (int j = 0; j < 25; j += 5) {
            for (int i = 0; i < 5; i++) bc[i] = st[j + i];
            for (int i = 0; i < 5; i++) st[j + i] ^= (~bc[(i + 1) % 5]) & bc[(i + 2) % 5];
        }
        st[0] ^= RC[r];
    }
}

void (*eth_keccakf)(uint64_t st[25]) = eth_keccakf_soft;

void keccak256(const uint8_t *in, size_t len, uint8_t out[32])
{
    uint64_t st[25] = { 0 };
    const size_t rate = 136;
    size_t pos = 0;
    for (size_t i = 0; i < len; i++) {
        st[pos / 8] ^= (uint64_t)in[i] << (8 * (pos % 8));
        if (++pos == rate) { eth_keccakf(st); pos = 0; }
    }
    st[pos / 8] ^= (uint64_t)0x01 << (8 * (pos % 8));               /* Keccak, not SHA-3 (0x06) */
    st[(rate - 1) / 8] ^= (uint64_t)0x80 << (8 * ((rate - 1) % 8));
    eth_keccakf(st);
    for (int i = 0; i < 32; i++) out[i] = (uint8_t)(st[i / 8] >> (8 * (i % 8)));
}

static void kstr(const char *s, uint8_t out[32])
{
    size_t n = 0;
    while (s[n]) n++;
    keccak256((const uint8_t *)s, n, out);
}

/* 32-byte big-endian v * m (m < 2^32) in place */
static void u256_mul_small(uint8_t v[32], uint32_t m)
{
    uint64_t carry = 0;
    for (int i = 31; i >= 0; i--) {
        uint64_t x = (uint64_t)v[i] * m + carry;
        v[i] = (uint8_t)x;
        carry = x >> 8;
    }
}

static void u256_from_u32(uint8_t v[32], uint32_t x)
{
    for (int i = 0; i < 32; i++) v[i] = 0;
    v[28] = (uint8_t)(x >> 24); v[29] = (uint8_t)(x >> 16); v[30] = (uint8_t)(x >> 8); v[31] = (uint8_t)x;
}

/* EIP-712 domain {name "BaoBid", version "1", chainId, verifyingContract} */
static void eth_domain(uint8_t dom[32])
{
    static const uint8_t contract[20] = ETH_CONTRACT;
    uint8_t buf[5 * 32];
    kstr("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)", buf);
    kstr("BaoBid", buf + 32);
    kstr("1", buf + 64);
    u256_from_u32(buf + 96, ETH_CHAIN_ID);
    for (int i = 0; i < 12; i++) buf[128 + i] = 0;
    for (int i = 0; i < 20; i++) buf[140 + i] = contract[i];
    keccak256(buf, 160, dom);
}

static void eth_typed(const uint8_t struct_hash[32], uint8_t out[32])
{
    uint8_t dom[32], m[66];
    eth_domain(dom);
    m[0] = 0x19; m[1] = 0x01;
    for (int i = 0; i < 32; i++) { m[2 + i] = dom[i]; m[34 + i] = struct_hash[i]; }
    keccak256(m, 66, out);
}

void eth_bid_digest(uint32_t lot, uint32_t amount_units, uint8_t out[32])
{
    uint8_t buf[3 * 32], h[32];
    kstr("Bid(uint256 lotId,uint256 amountWei)", buf);
    u256_from_u32(buf + 32, lot);
    u256_from_u32(buf + 64, amount_units);
    u256_mul_small(buf + 64, ETH_UNIT_WEI_E6);
    u256_mul_small(buf + 64, ETH_UNIT_WEI_E6);
    keccak256(buf, 96, h);
    eth_typed(h, out);
}

void eth_claim_digest(const char *name, uint32_t limit_units, uint32_t nonce, uint8_t out[32])
{
    uint8_t buf[4 * 32], h[32];
    kstr("Claim(string name,uint256 limitWei,uint256 nonce)", buf);
    kstr(name, buf + 32);
    u256_from_u32(buf + 64, limit_units);
    u256_mul_small(buf + 64, ETH_UNIT_WEI_E6);
    u256_mul_small(buf + 64, ETH_UNIT_WEI_E6);
    u256_from_u32(buf + 96, nonce);
    keccak256(buf, 128, h);
    eth_typed(h, out);
}

void eth_address(const uint8_t pub[64], uint8_t addr[20])
{
    uint8_t h[32];
    keccak256(pub, 64, h);
    for (int i = 0; i < 20; i++) addr[i] = h[12 + i];
}

void eth_address_text(const uint8_t addr[20], char out[43])
{
    static const char hx[] = "0123456789abcdef";
    char low[40];
    uint8_t h[32];
    for (int i = 0; i < 20; i++) { low[2 * i] = hx[addr[i] >> 4]; low[2 * i + 1] = hx[addr[i] & 15]; }
    keccak256((const uint8_t *)low, 40, h);
    out[0] = '0'; out[1] = 'x';
    for (int i = 0; i < 40; i++) {
        uint8_t nib = (i % 2) ? (h[i / 2] & 15) : (h[i / 2] >> 4);
        char c = low[i];
        out[2 + i] = (c >= 'a' && nib >= 8) ? (char)(c - 32) : c;
    }
    out[42] = 0;
}

int eth_low_s(uint8_t sig[64])
{
    static const uint8_t N[32] = {
        0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFE,
        0xBA,0xAE,0xDC,0xE6,0xAF,0x48,0xA0,0x3B,0xBF,0xD2,0x5E,0x8C,0xD0,0x36,0x41,0x41 };
    static const uint8_t HALF[32] = {
        0x7F,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,
        0x5D,0x57,0x6E,0x73,0x57,0xA4,0x50,0x1D,0xDF,0xE9,0x2F,0x46,0x68,0x1B,0x20,0xA0 };
    uint8_t *s = sig + 32;
    int i = 0;
    while (i < 32 && s[i] == HALF[i]) i++;
    if (i == 32 || s[i] < HALF[i]) return 0;
    int borrow = 0;
    for (int k = 31; k >= 0; k--) {
        int d = (int)N[k] - (int)s[k] - borrow;
        borrow = d < 0;
        s[k] = (uint8_t)(d + (borrow ? 256 : 0));
    }
    return 1;
}

/* ---------------- RLP, just enough for one EIP-1559 transaction ---------------- */

/* Appends the RLP of a byte string, leading zeros already stripped by the caller
 * where it is a number. Strings here are under 56 bytes. */
static uint32_t rlp_bytes(uint8_t *o, const uint8_t *b, uint32_t n)
{
    uint32_t k = 0;
    if (n == 1 && b[0] < 0x80) { o[0] = b[0]; return 1; }
    o[k++] = (uint8_t)(0x80 + n);
    for (uint32_t i = 0; i < n; i++) o[k++] = b[i];
    return k;
}

/* RLP of a big-endian number held in n bytes (minimal: no leading zeros; 0 is 0x80) */
static uint32_t rlp_num_be(uint8_t *o, const uint8_t *b, uint32_t n)
{
    while (n > 0 && b[0] == 0) { b++; n--; }
    if (n == 0) { o[0] = 0x80; return 1; }
    return rlp_bytes(o, b, n);
}

static uint32_t rlp_u64(uint8_t *o, uint64_t v)
{
    uint8_t b[8];
    for (int i = 7; i >= 0; i--) { b[i] = (uint8_t)v; v >>= 8; }
    return rlp_num_be(o, b, 8);
}

void eth_calldata_digest(uint32_t lot, uint8_t out[32])
{
    uint8_t m[32 + 36];
    u256_from_u32(m, 36);                                               /* uint256(len(calldata)) */
    m[32] = 0xc2; m[33] = 0x90; m[34] = 0xd6; m[35] = 0x91;             /* pay(uint256) */
    u256_from_u32(m + 36, lot);
    keccak256(m, sizeof(m), out);
}

void eth_pay_tx_digest(uint64_t nonce, uint64_t tip_wei, uint64_t max_fee_wei, uint64_t gas,
                       uint32_t lot, uint32_t amount_units, uint8_t out[32])
{
    static const uint8_t contract[20] = ETH_CONTRACT;
    uint8_t body[200], value[32], data[36];
    uint32_t k = 0;

    u256_from_u32(value, amount_units);
    u256_mul_small(value, ETH_UNIT_WEI_E6);
    u256_mul_small(value, ETH_UNIT_WEI_E6);
    data[0] = 0xc2; data[1] = 0x90; data[2] = 0xd6; data[3] = 0x91;     /* pay(uint256) */
    u256_from_u32(data + 4, lot);

    k += rlp_u64(body + k, ETH_CHAIN_ID);
    k += rlp_u64(body + k, nonce);
    k += rlp_u64(body + k, tip_wei);
    k += rlp_u64(body + k, max_fee_wei);
    k += rlp_u64(body + k, gas);
    k += rlp_bytes(body + k, contract, 20);
    k += rlp_num_be(body + k, value, 32);
    k += rlp_bytes(body + k, data, 36);                                 /* data: selector + lot */
    body[k++] = 0xc0;                                                   /* empty access list */

    uint8_t tx[204];
    uint32_t t = 0;
    tx[t++] = 0x02;                                                     /* EIP-2718 type */
    if (k < 56) tx[t++] = (uint8_t)(0xc0 + k);                          /* list header */
    else { tx[t++] = 0xf8; tx[t++] = (uint8_t)k; }
    for (uint32_t i = 0; i < k; i++) tx[t++] = body[i];
    keccak256(tx, t, out);
}
