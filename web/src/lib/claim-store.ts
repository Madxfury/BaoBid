import { claimSignedBy, type ClaimRequest, type Owner, type SignedClaim } from "./claims";
import { tagWallet } from "./chain";
import { neon } from "@neondatabase/serverless";

/*
 * Where claims wait and where signed ones are kept: BaoBid's own Postgres
 * database on Neon (added from the Vercel project's Storage tab, which sets
 * DATABASE_URL), reached over Neon's HTTP driver. One small key-value
 * table. Without DATABASE_URL, as in local development, a map in this
 * server's memory stands in.
 */

const url = process.env.DATABASE_URL;
const sql = url ? neon(url) : null;

const memory = (globalThis as unknown as { __baobidClaims?: Map<string, { v: string; until: number }> }).__baobidClaims ??
  new Map<string, { v: string; until: number }>();
(globalThis as unknown as { __baobidClaims?: Map<string, { v: string; until: number }> }).__baobidClaims = memory;

export const storeKind = sql ? "postgres" : "memory";

let ready: Promise<unknown> | null = null;
function table() {
  ready ??= sql!`CREATE TABLE IF NOT EXISTS baobid_kv (k text PRIMARY KEY, v text NOT NULL, until bigint NOT NULL DEFAULT 0)`;
  return ready;
}

async function get<T>(key: string): Promise<T | null> {
  let raw: string | null = null;
  if (sql) {
    await table();
    const rows = (await sql`SELECT v FROM baobid_kv WHERE k = ${key} AND (until = 0 OR until > ${Date.now()})`) as { v: string }[];
    raw = rows[0]?.v ?? null;
  } else {
    const e = memory.get(key);
    raw = e && (e.until === 0 || e.until > Date.now()) ? e.v : null;
  }
  return raw ? (JSON.parse(raw) as T) : null;
}

async function set(key: string, value: unknown, ttlMs = 0): Promise<void> {
  const v = JSON.stringify(value);
  const until = ttlMs ? Date.now() + ttlMs : 0;
  if (sql) {
    await table();
    await sql`INSERT INTO baobid_kv (k, v, until) VALUES (${key}, ${v}, ${until})
              ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v, until = EXCLUDED.until`;
  } else memory.set(key, { v, until });
}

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
