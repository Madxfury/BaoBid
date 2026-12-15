import { getOwner, getRequest, isTag } from "@/lib/claim-store";
import { REQUEST_TTL_MS, type TagClaimState } from "@/lib/claims";

/**
 * Whether the TAG is claimed (as the chip signed it) and any claim on its
 * way to it. Never a name: bidding is anonymous.
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/tags/[n]">) {
  const n = Number((await ctx.params).n);
  if (!isTag(n)) return Response.json({ error: "no such TAG" }, { status: 404 });
  const [owner, request] = await Promise.all([getOwner(n), getRequest(n)]);
  if (request && (request.status === "waiting" || request.status === "sent") && Date.now() - request.createdMs > REQUEST_TTL_MS) {
    // the laptop's reason for holding it (its TAG is off, say), else silence from the room
    const held = request.status === "waiting" ? request.detail : undefined;
    request.status = "failed";
    request.detail = held ?? "the auction room did not answer";
  }
  let pub: TagClaimState["request"] = null;
  if (request) {
    const { name: _name, ...rest } = request; // eslint-disable-line @typescript-eslint/no-unused-vars
    pub = rest;
  }
  const body: TagClaimState = { owner, request: pub };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
