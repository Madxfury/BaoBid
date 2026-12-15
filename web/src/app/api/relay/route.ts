import { allRequests, getRequest, isTag, setOwner, setRequest, storeKind } from "@/lib/claim-store";
import { tagWallet } from "@/lib/chain";
import { claimSignedBy, REQUEST_TTL_MS, type RequestStatus } from "@/lib/claims";
import { getOpenRequest } from "@/lib/item-store";
import { OPEN_TTL_MS } from "@/lib/items";
import { isOperator } from "@/lib/operator-auth";

/*
 * The auctioneer's laptop (tools/auctioneer.py with --site) polls here for
 * claims to send to the TAGs and lots to open on the gateway, and reports
 * back what happened. It signs in as the contract's operator (operator-auth.ts).
 */

const allowed = isOperator;

/** Requests the laptop should send now: claims for the TAGs, and a lot to open (from the dashboard). */
export async function GET(req: Request) {
  if (!(await allowed(req))) return Response.json({ error: "unauthorized" }, { status: 401 });
  const now = Date.now();
  const pending = (await allRequests()).filter((r) => r.status === "waiting" && now - r.createdMs < REQUEST_TTL_MS);
  const o = await getOpenRequest();
  const open = o && o.status === "waiting" && now - o.createdMs < OPEN_TTL_MS ? o : null;
  return Response.json({ store: storeKind, pending, open }, { headers: { "Cache-Control": "no-store" } });
}

const STATUSES: RequestStatus[] = ["waiting", "sent", "signed", "declined", "busy", "failed"];

/**
 * { tag, id, status, detail?, claim?: { name, limit, nonce, sig }, nonce? (with "sent": the claim's nonce) }
 * "waiting" with a detail says why the laptop is holding a claim (its TAG is off, say); it stays pending.
 */
export async function POST(req: Request) {
  if (!(await allowed(req))) return Response.json({ error: "unauthorized" }, { status: 401 });
  const b = (await req.json().catch(() => null)) as {
    tag: number;
    id: number;
    status: RequestStatus;
    detail?: string;
    claim?: { name: string; limit: number; nonce: number; sig: string };
    nonce?: number | null;
  };
  if (!b || typeof b !== "object" || !isTag(b.tag) || !STATUSES.includes(b.status)) {
    return Response.json({ error: "bad report" }, { status: 400 });
  }
  const r = await getRequest(b.tag);
  if (!r || r.id !== b.id) return Response.json({ error: "no such request" }, { status: 404 });
  if (b.status === "waiting" && r.status !== "waiting") return Response.json({ error: "already on its way" }, { status: 409 });
  if (b.status === "signed") {
    const c = b.claim;
    if (!c || c.name !== r.name || c.limit !== r.limit || !/^[0-9a-f]{128}$/.test(c.sig) || !Number.isInteger(c.nonce)) {
      return Response.json({ error: "claim does not match the request" }, { status: 400 });
    }
    // the chip's signature, checked against the TAG's wallet on Sepolia; then the name is dropped
    const wallet = await tagWallet(b.tag);
    if (!wallet || !(await claimSignedBy(c, wallet))) {
      return Response.json({ error: "the signature does not match the TAG's wallet" }, { status: 400 });
    }
    await setOwner(b.tag, c.name ? { tag: b.tag, limit: c.limit, nonce: c.nonce, atMs: Date.now() } : null);
  }
  if (b.status === "sent" && Number.isSafeInteger(b.nonce) && (b.nonce as number) > 0) r.nonce = b.nonce as number;
  r.status = b.status;
  r.detail = typeof b.detail === "string" ? b.detail.slice(0, 80) : undefined;
  if (b.status !== "sent" && b.status !== "waiting") r.name = ""; // the TAG has answered: the name is not kept
  r.updatedMs = Date.now();
  await setRequest(r);
  return Response.json(r);
}
