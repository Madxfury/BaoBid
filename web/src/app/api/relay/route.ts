import { recoverMessageAddress, type Hex } from "viem";
import { allRequests, getRequest, isTag, setOwner, setRequest, storeKind } from "@/lib/claim-store";
import { REQUEST_TTL_MS, type RequestStatus } from "@/lib/claims";
import { config } from "@/lib/config";

/*
 * The auctioneer's laptop (tools/auctioneer.py bridge) polls here for
 * claims to send to the TAGs and reports back what each TAG did. It signs
 * in with the contract operator's key, the one it already uses on Sepolia:
 * "Authorization: BaoBid <unix seconds>.<signature>" over the message
 * "BaoBid relay <unix seconds>", accepted for two minutes. So no secret has
 * to be stored on this server. `next dev` also accepts "Bearer dev".
 */

async function allowed(req: Request): Promise<boolean> {
  const auth = req.headers.get("authorization") ?? "";
  if (process.env.NODE_ENV === "development" && auth === "Bearer dev") return true;
  const m = /^BaoBid (\d{9,11})\.(0x[0-9a-fA-F]{130})$/.exec(auth);
  if (!m || Math.abs(Date.now() / 1000 - Number(m[1])) > 120) return false;
  try {
    const who = await recoverMessageAddress({ message: `BaoBid relay ${m[1]}`, signature: m[2] as Hex });
    return who.toLowerCase() === config.operator.toLowerCase();
  } catch {
    return false;
  }
}

/** Requests the laptop should send now. */
export async function GET(req: Request) {
  if (!(await allowed(req))) return Response.json({ error: "unauthorized" }, { status: 401 });
  const now = Date.now();
  const pending = (await allRequests()).filter((r) => r.status === "waiting" && now - r.createdMs < REQUEST_TTL_MS);
  return Response.json({ store: storeKind, pending }, { headers: { "Cache-Control": "no-store" } });
}

const STATUSES: RequestStatus[] = ["sent", "signed", "declined", "busy", "failed"];

/** { tag, id, status, detail?, claim?: { name, limit, nonce, sig } } */
export async function POST(req: Request) {
  if (!(await allowed(req))) return Response.json({ error: "unauthorized" }, { status: 401 });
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
