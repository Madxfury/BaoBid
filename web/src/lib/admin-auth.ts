import { createHash, createHmac, timingSafeEqual } from "node:crypto";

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
