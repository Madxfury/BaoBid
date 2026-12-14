import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import * as kv from "./kv";

/*
 * Sign-in for the admin dashboard. Bidders never sign in: bidding is
 * anonymous. Only the auctioneer does, with the password in the
 * ADMIN_PASSWORD environment variable (set it in the Vercel project's
 * settings). Without it the dashboard stays shut, except under `next dev`,
 * where the password is "dev", like the relay's "Bearer dev".
 *
 * A signed-in browser holds an HttpOnly cookie "<expiry>.<HMAC>", keyed by
 * the password, so nothing else has to be stored and changing the password
 * signs everyone out.
 */

const COOKIE = "baobid_admin";
const SESSION_SECONDS = 12 * 60 * 60;

function password(): string | null {
  const p = process.env.ADMIN_PASSWORD;
  if (p) return p;
  return process.env.NODE_ENV === "development" ? "dev" : null;
}

export const adminConfigured = () => password() !== null;

/**
 * The password itself, for the faint hint in the sign-in box: only on a dev
 * server, or when the site opts in with ADMIN_SHOW_PASSWORD=1 (say, for a
 * demo). Anyone who opens /admin can read it, so leave it off for real auctions.
 */
export function passwordHint(): string | null {
  const show = process.env.NODE_ENV === "development" || process.env.ADMIN_SHOW_PASSWORD === "1";
  return show ? password() : null;
}

const digest = (s: string) => createHash("sha256").update(s).digest();
const mac = (key: string, exp: number) => createHmac("sha256", key).update(`baobid-admin ${exp}`).digest("hex");

export function passwordMatches(given: string): boolean {
  const p = password();
  return !!p && timingSafeEqual(digest(given), digest(p));
}

function readCookie(req: Request): string | null {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return v.join("=");
  }
  return null;
}

export function isAdmin(req: Request): boolean {
  const p = password();
  const m = /^(\d{9,11})\.([0-9a-f]{64})$/.exec(readCookie(req) ?? "");
  if (!p || !m) return false;
  const exp = Number(m[1]);
  if (exp < Date.now() / 1000) return false;
  return timingSafeEqual(Buffer.from(m[2], "hex"), Buffer.from(mac(p, exp), "hex"));
}

const attrs = () => `Path=/; HttpOnly; SameSite=Strict${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;

export function sessionCookie(): string {
  const exp = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  return `${COOKIE}=${exp}.${mac(password()!, exp)}; Max-Age=${SESSION_SECONDS}; ${attrs()}`;
}

export const clearedCookie = () => `${COOKIE}=; Max-Age=0; ${attrs()}`;

export const unauthorized = () => Response.json({ error: "Sign in again." }, { status: 401, headers: { "Cache-Control": "no-store" } });

/*
 * Sign-in throttling. The 800 ms pause after a wrong password slows one
 * guesser, but not many guesses sent at once. So each address gets
 * FAIL_MAX wrong passwords per FAIL_WINDOW_MS (counted in the shared store,
 * across all of the site's servers); after that, sign-in from it answers 429
 * until the window has passed. Only a hash of the address is stored. A right
 * password clears the count.
 */
const FAIL_MAX = 10;
export const FAIL_WINDOW_MS = 15 * 60 * 1000;

function failKey(req: Request): string {
  // on Vercel, x-forwarded-for is set by the platform; its first entry is the visitor
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "unknown";
  return `baobid:signin-fails:${createHash("sha256").update(`baobid ${ip}`).digest("hex").slice(0, 32)}`;
}

export async function signInBlocked(req: Request): Promise<boolean> {
  return ((await kv.get<number>(failKey(req))) ?? 0) >= FAIL_MAX;
}

export async function noteFailedSignIn(req: Request): Promise<void> {
  await kv.update<number>(failKey(req), (n) => (n ?? 0) + 1, FAIL_WINDOW_MS);
}

export async function clearFailedSignIns(req: Request): Promise<void> {
  await kv.del(failKey(req));
}
