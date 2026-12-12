import { timingSafeEqual } from "node:crypto";
import { allRequests, getRequest, isTag, setOwner, setRequest, storeKind } from "@/lib/claim-store";
import { REQUEST_TTL_MS, type RequestStatus } from "@/lib/claims";

/*
 * The auctioneer's laptop (tools/auctioneer.py bridge) polls here for
 * claims to send to the TAGs and reports back what each TAG did. It signs
 * in with RELAY_TOKEN, a secret only the laptop and this server know.
 */

function allowed(req: Request): boolean {
  const want = process.env.RELAY_TOKEN ?? (process.env.NODE_ENV === "development" ? "dev" : "");
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  if (!want || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

/** Requests the laptop should send now. */
export async function GET(req: Request) {
  if (!allowed(req)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const now = Date.now();
  const pending = (await allRequests()).filter((r) => r.status === "waiting" && now - r.createdMs < REQUEST_TTL_MS);
  return Response.json({ store: storeKind, pending }, { headers: { "Cache-Control": "no-store" } });
}

const STATUSES: RequestStatus[] = ["sent", "signed", "declined", "busy", "failed"];

/** { tag, id, status, detail?, claim?: { name, limit, nonce, sig } } */
export async function POST(req: Request) {
  if (!allowed(req)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const b = (await req.json()) as {
    tag: number;
    id: number;
    status: RequestStatus;
    detail?: string;
    claim?: { name: string; limit: number; nonce: number; sig: string };
  };
  if (!isTag(b.tag) || !STATUSES.includes(b.status)) return Response.json({ error: "bad report" }, { status: 400 });
  const r = await getRequest(b.tag);
  if (!r || r.id !== b.id) return Response.json({ error: "no such request" }, { status: 404 });
  if (b.status === "signed") {
    const c = b.claim;
    if (!c || c.name !== r.name || c.limit !== r.limit || !/^[0-9a-f]{128}$/.test(c.sig) || !Number.isInteger(c.nonce)) {
      return Response.json({ error: "claim does not match the request" }, { status: 400 });
    }
    await setOwner({ tag: b.tag, name: c.name, limit: c.limit, nonce: c.nonce, sig: c.sig, atMs: Date.now() });
  }
  r.status = b.status;
  r.detail = b.detail?.slice(0, 80);
  r.updatedMs = Date.now();
  await setRequest(r);
  return Response.json(r);
}
