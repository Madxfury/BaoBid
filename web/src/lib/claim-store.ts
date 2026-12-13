import { claimSignedBy, type ClaimRequest, type Owner, type SignedClaim } from "./claims";
import { tagWallet } from "./chain";
import { get, set } from "./kv";

export { storeKind } from "./kv";

/*
 * Where claims wait and where signed ones are kept, in the shared
 * key-value store (see kv.ts).
 */

const TAGS = [1, 2];

/**
 * Who owns a TAG, without the name. Records from before anonymous bidding
 * still hold the name and signature: they are checked against the TAG's
 * wallet once more and rewritten without them.
 */
export async function getOwner(tag: number): Promise<Owner | null> {
  const raw = await get<Owner | SignedClaim>(`baobid:owner:${tag}`);
  if (!raw || !("sig" in raw)) return raw;
  const wallet = await tagWallet(tag);
  const ok = !!raw.name && !!wallet && (await claimSignedBy(raw, wallet));
  const owner = ok ? { tag, limit: raw.limit, nonce: raw.nonce, atMs: raw.atMs } : null;
  await setOwner(tag, owner);
  return owner;
}
/** null = nobody owns the TAG. */
export const setOwner = (tag: number, owner: Owner | null) => set(`baobid:owner:${tag}`, owner);
export const getRequest = (tag: number) => get<ClaimRequest>(`baobid:request:${tag}`);
/** Requests live a little longer than they may wait, so their outcome can still be read. */
export const setRequest = (req: ClaimRequest) => set(`baobid:request:${req.tag}`, req, 10 * 60_000);
export async function allRequests(): Promise<ClaimRequest[]> {
  return (await Promise.all(TAGS.map(getRequest))).filter((r): r is ClaimRequest => r !== null);
}
export const isTag = (n: number) => TAGS.includes(n);
