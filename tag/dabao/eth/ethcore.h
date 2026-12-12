/*
 * BaoBid TAG: Ethereum helpers with no hardware in them (Keccak-256,
 * EIP-712 bid digest, address from a secp256k1 public key, low s).
 * Pure C, so the same file is tested on the laptop (tools/test_ethcore.py).
 */
#ifndef BAOBID_ETHCORE_H
#define BAOBID_ETHCORE_H
#include <stdint.h>
#include <stddef.h>

#define ETH_CHAIN_ID      11155111u          /* Sepolia */
#define ETH_UNIT_WEI_E6   1000000u           /* 1 price unit = 1e12 wei = 0.000001 ETH (two x1e6 steps) */
/* BaoBidAuction on Sepolia: the first contract made by the test deployer
 * 0x157d42B2F09E65b096E013A20dC199CD326d19da (its nonce 0). Pinned here so a
 * hacked gateway cannot point a TAG's signatures at another contract. */
#define ETH_CONTRACT { 0x20,0x2C,0xbE,0x1b,0xD1,0xc4,0x07,0x74,0xD0,0xaD, \
                       0xdd,0xDe,0xBD,0x43,0x6E,0xBd,0x25,0x70,0x48,0xeb }

void keccak256(const uint8_t *in, size_t len, uint8_t out[32]);
/* The Keccak-f[1600] permutation keccak256 runs, lane i = state bytes
 * 8i..8i+7 little endian. eth_keccakf_soft is the portable one; the
 * device firmware may point eth_keccakf at the chip's hash engine
 * (keccak_hw.c) once that passes its self-test. */
void eth_keccakf_soft(uint64_t st[25]);
extern void (*eth_keccakf)(uint64_t st[25]);
/* EIP-712 digest of Bid(uint256 lotId,uint256 amountWei), domain
 * {name "BaoBid", version "1", chainId, verifyingContract}. */
void eth_bid_digest(uint32_t lot, uint32_t amount_units, uint8_t out[32]);
/* EIP-712 digest of Claim(string name,uint256 limitWei,uint256 nonce),
 * same domain: "this TAG belongs to <name>, who lets it spend at most
 * limitWei per bid". name "" releases the TAG. */
void eth_claim_digest(const char *name, uint32_t limit_units, uint32_t nonce, uint8_t out[32]);
/* Hash to sign for the EIP-1559 (type 2) Sepolia transaction that pays
 * for a lot from this TAG's wallet: to = the pinned contract, value =
 * amount_units * 1e12 wei, data = pay(lotId), empty access list. */
void eth_pay_tx_digest(uint64_t nonce, uint64_t tip_wei, uint64_t max_fee_wei, uint64_t gas,
                       uint32_t lot, uint32_t amount_units, uint8_t out[32]);
/* ERC-8213 Calldata Digest of that payment's calldata, pay(lotId):
 * keccak256(uint256(36) || calldata). A signer shows it so the person can
 * compare it with what the wallet or website says it is paying for. */
void eth_calldata_digest(uint32_t lot, uint8_t out[32]);
/* address = last 20 bytes of keccak(x || y) */
void eth_address(const uint8_t pub[64], uint8_t addr[20]);
/* "0x" + EIP-55 mixed-case hex, 43 bytes with the 0 */
void eth_address_text(const uint8_t addr[20], char out[43]);
/* If s > n/2, s = n - s (EIP-2). Returns 1 when it flipped s. */
int eth_low_s(uint8_t sig[64]);
#endif
