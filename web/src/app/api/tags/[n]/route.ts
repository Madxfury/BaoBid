import { getOwner, getRequest, isTag } from "@/lib/claim-store";
import { REQUEST_TTL_MS, type TagClaimState } from "@/lib/claims";

/** Who owns the TAG (as the chip signed it) and any claim on its way to it. */
export async function GET(_req: Request, ctx: RouteContext<"/api/tags/[n]">) {
  const n = Number((await ctx.params).n);
  if (!isTag(n)) return Response.json({ error: "no such TAG" }, { status: 404 });
  const [owner, request] = await Promise.all([getOwner(n), getRequest(n)]);
  if (request && (request.status === "waiting" || request.status === "sent") && Date.now() - request.createdMs > REQUEST_TTL_MS) {
    request.status = "failed";
    request.detail = "the auction room did not answer";
  }
  const body: TagClaimState = { owner, request };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
