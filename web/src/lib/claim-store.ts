import type { ClaimRequest, SignedClaim } from "./claims";

/*
 * Where claims wait and where signed ones are kept: a Redis database over
 * its REST API (Upstash, added to the Vercel project from its Storage tab,
 * which sets KV_REST_API_URL and KV_REST_API_TOKEN). Without one, as in
 * local development, a map in this server's memory stands in.
 */

const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;

const memory = (globalThis as unknown as { __baobidClaims?: Map<string, { v: string; until: number }> }).__baobidClaims ??
  new Map<string, { v: string; until: number }>();
(globalThis as unknown as { __baobidClaims?: Map<string, { v: string; until: number }> }).__baobidClaims = memory;

export const storeKind = url && token ? "redis" : "memory";

async function redis(cmd: (string | number)[]): Promise<unknown> {
  const res = await fetch(url!, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`store ${res.status}`);
  return ((await res.json()) as { result: unknown }).result;
}

async function get<T>(key: string): Promise<T | null> {
  let raw: string | null;
  if (storeKind === "redis") raw = (await redis(["GET", key])) as string | null;
  else {
    const e = memory.get(key);
    raw = e && (e.until === 0 || e.until > Date.now()) ? e.v : null;
  }
  return raw ? (JSON.parse(raw) as T) : null;
}

async function set(key: string, value: unknown, ttlMs = 0): Promise<void> {
  const v = JSON.stringify(value);
  if (storeKind === "redis") await redis(ttlMs ? ["SET", key, v, "PX", ttlMs] : ["SET", key, v]);
  else memory.set(key, { v, until: ttlMs ? Date.now() + ttlMs : 0 });
}

const TAGS = [1, 2];
export const getOwner = (tag: number) => get<SignedClaim>(`baobid:owner:${tag}`);
export const setOwner = (claim: SignedClaim) => set(`baobid:owner:${claim.tag}`, claim);
export const getRequest = (tag: number) => get<ClaimRequest>(`baobid:request:${tag}`);
/** Requests live a little longer than they may wait, so their outcome can still be read. */
export const setRequest = (req: ClaimRequest) => set(`baobid:request:${req.tag}`, req, 10 * 60_000);
export async function allRequests(): Promise<ClaimRequest[]> {
  return (await Promise.all(TAGS.map(getRequest))).filter((r): r is ClaimRequest => r !== null);
}
export const isTag = (n: number) => TAGS.includes(n);
