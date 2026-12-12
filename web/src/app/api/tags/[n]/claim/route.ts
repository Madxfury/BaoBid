import { getOwner, getRequest, isTag, setRequest } from "@/lib/claim-store";
import { LIMIT_MAX, LIMIT_MIN, NAME_RE, REQUEST_TTL_MS, type ClaimRequest } from "@/lib/claims";

/*
 * Ask for a TAG: { name, limit } in auction units, or { release: true }.
 * Nothing happens until someone holding the TAG presses BID on it, so the
 * request itself needs no sign-in. One request per TAG at a time.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/tags/[n]/claim">) {
  const n = Number((await ctx.params).n);
  if (!isTag(n)) return Response.json({ error: "no such TAG" }, { status: 404 });
  let body: { name?: unknown; limit?: unknown; release?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "send JSON" }, { status: 400 });
  }
  const release = body.release === true;
  const name = release ? "" : String(body.name ?? "").trim();
  const limit = release ? 0 : Number(body.limit);
  if (!release && !NAME_RE.test(name)) {
    return Response.json({ error: "Use 1 to 12 letters, digits, dots, dashes or underscores, no spaces." }, { status: 400 });
  }
  if (!release && !(Number.isInteger(limit) && limit >= LIMIT_MIN && limit <= LIMIT_MAX)) {
    return Response.json({ error: "The limit must be between 0.0001 and 0.05 ETH." }, { status: 400 });
  }
  if (release && !(await getOwner(n))) return Response.json({ error: "Nobody owns this TAG." }, { status: 409 });

  const now = Date.now();
  const open = await getRequest(n);
  if (open && (open.status === "waiting" || open.status === "sent") && now - open.createdMs < REQUEST_TTL_MS) {
    return Response.json({ error: "This TAG is already answering another request. Try again in a minute." }, { status: 409 });
  }
  const request: ClaimRequest = { tag: n, id: Math.floor(now / 1000), release, name, limit, createdMs: now, status: "waiting", updatedMs: now };
  await setRequest(request);
  return Response.json(request, { status: 201 });
}
