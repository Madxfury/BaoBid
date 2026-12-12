import { recoverTypedDataAddress, type Address, type Hex } from "viem";
import { config } from "./config";

/*
 * Tap-to-claim. Someone taps a TAG's NFC sticker, which holds nothing but
 * this site's /tags/<n> address, and asks to own the TAG. The request goes
 * to the auctioneer's laptop, the laptop sends it through the gateway, and
 * the TAG shows it on its own screen. Only a BID press on the TAG makes
 * the chip sign it. The site shows an owner only when that signature
 * recovers to the TAG's own wallet on Sepolia, so nothing in between
 * (the database, the laptop, this server) can make up an owner.
 */

export const NAME_RE = /^[A-Za-z0-9._-]{1,12}$/;
/** Per-bid limits an owner may set, in auction units (1 unit = 10^12 wei). */
export const LIMIT_MIN = 100; // 0.0001 ETH
export const LIMIT_MAX = 50_000; // 0.05 ETH, the cap built into the TAG firmware
export const LIMIT_CHOICES = [1_000, 5_000, 10_000, 50_000];
/** How long a request may wait for the BID press (the TAG itself waits 30 s). */
export const REQUEST_TTL_MS = 120_000;

/** What the TAG signed, as the laptop reported it. */
export type SignedClaim = {
  tag: number;
  /** "" = the TAG was released and has no owner. */
  name: string;
  limit: number;
  nonce: number;
  /** r || s, 128 hex characters, as the chip made it. */
  sig: string;
  atMs: number;
};

export type RequestStatus = "waiting" | "sent" | "signed" | "declined" | "busy" | "failed";

/** A claim (or release) on its way to a TAG. */
export type ClaimRequest = {
  tag: number;
  id: number;
  /** "" = release. */
  name: string;
  limit: number;
  createdMs: number;
  status: RequestStatus;
  /** Why it did not happen, in a few words. */
  detail?: string;
  updatedMs: number;
};

export type TagClaimState = { owner: SignedClaim | null; request: ClaimRequest | null };

export const claimTypes = {
  Claim: [
    { name: "name", type: "string" },
    { name: "limitWei", type: "uint256" },
    { name: "nonce", type: "uint256" },
  ],
} as const;

export const domain = { name: "BaoBid", version: "1", chainId: config.chainId, verifyingContract: config.contract } as const;

/** True when the claim was signed by `wallet` (the chip gives r || s; v is 27 or 28). */
export async function claimSignedBy(claim: SignedClaim, wallet: Address): Promise<boolean> {
  if (!/^[0-9a-f]{128}$/.test(claim.sig)) return false;
  for (const v of ["1b", "1c"]) {
    try {
      const who = await recoverTypedDataAddress({
        domain,
        types: claimTypes,
        primaryType: "Claim",
        message: { name: claim.name, limitWei: BigInt(claim.limit) * config.unitWei, nonce: BigInt(claim.nonce) },
        signature: `0x${claim.sig}${v}` as Hex,
      });
      if (who.toLowerCase() === wallet.toLowerCase()) return true;
    } catch {
      /* try the other v */
    }
  }
  return false;
}

/** "0.01" from 10000 units. */
export function unitsToEth(units: number): string {
  const s = (units / 1_000_000).toFixed(6);
  return s.replace(/\.?0+$/, "");
}
