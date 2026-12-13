import { neon } from "@neondatabase/serverless";

/*
 * BaoBid's own Postgres database on Neon (added from the Vercel project's
 * Storage tab, which sets DATABASE_URL), reached over Neon's HTTP driver.
 * One small key-value table, shared by tap-to-claim and the admin's item
 * list. Without DATABASE_URL, as in local development, a map in this
 * server's memory stands in (it empties when the dev server restarts).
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

async function getRaw(key: string): Promise<string | null> {
  if (sql) {
    await table();
    const rows = (await sql`SELECT v FROM baobid_kv WHERE k = ${key} AND (until = 0 OR until > ${Date.now()})`) as { v: string }[];
    return rows[0]?.v ?? null;
  }
  const e = memory.get(key);
  return e && (e.until === 0 || e.until > Date.now()) ? e.v : null;
}

export async function get<T>(key: string): Promise<T | null> {
  const raw = await getRaw(key);
  return raw ? (JSON.parse(raw) as T) : null;
}

/** Write `v` only if the record still holds `old` (null: no live record), so a change made meanwhile is never overwritten. */
async function swap(key: string, old: string | null, v: string, until: number): Promise<boolean> {
  const now = Date.now();
  if (sql) {
    await table();
    const rows = (
      old === null
        ? await sql`INSERT INTO baobid_kv (k, v, until) VALUES (${key}, ${v}, ${until})
                    ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v, until = EXCLUDED.until
                    WHERE baobid_kv.until <> 0 AND baobid_kv.until <= ${now} RETURNING k`
        : await sql`UPDATE baobid_kv SET v = ${v}, until = ${until}
                    WHERE k = ${key} AND v = ${old} AND (until = 0 OR until > ${now}) RETURNING k`
    ) as { k: string }[];
    return rows.length === 1;
  }
  const e = memory.get(key);
  const cur = e && (e.until === 0 || e.until > now) ? e.v : null;
  if (cur !== old) return false;
  memory.set(key, { v, until });
  return true;
}

/**
 * Read, change and write one record without losing a change someone else
 * made in between (say, the hammer landing while the admin saves an item):
 * if the record moved, read it again and redo the change. `change` returns
 * the new value, or undefined to leave the record as it is.
 */
export async function update<T>(key: string, change: (old: T | null) => T | undefined, ttlMs = 0): Promise<T | null> {
  for (let attempt = 0; ; attempt++) {
    const raw = await getRaw(key);
    const old = raw ? (JSON.parse(raw) as T) : null;
    const next = change(old);
    if (next === undefined) return old;
    if (await swap(key, raw, JSON.stringify(next), ttlMs ? Date.now() + ttlMs : 0)) return next;
    if (attempt >= 8) throw new Error(`${key}: too many writes at once, try again`);
    await new Promise((r) => setTimeout(r, 20 + Math.random() * 60 * (attempt + 1)));
  }
}

export async function set(key: string, value: unknown, ttlMs = 0): Promise<void> {
  const v = JSON.stringify(value);
  const until = ttlMs ? Date.now() + ttlMs : 0;
  if (sql) {
    await table();
    await sql`INSERT INTO baobid_kv (k, v, until) VALUES (${key}, ${v}, ${until})
              ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v, until = EXCLUDED.until`;
  } else memory.set(key, { v, until });
}

export async function del(key: string): Promise<void> {
  if (sql) {
    await table();
    await sql`DELETE FROM baobid_kv WHERE k = ${key}`;
  } else memory.delete(key);
}
