import { isAdmin, unauthorized } from "@/lib/admin-auth";
import { getOpenRequest } from "@/lib/item-store";
import { OPEN_TTL_MS } from "@/lib/items";

/** The last request to open a lot, and how it went. */
export async function GET(req: Request) {
  if (!isAdmin(req)) return unauthorized();
  const r = await getOpenRequest();
  if (r && (r.status === "waiting" || r.status === "sent") && Date.now() - r.createdMs > OPEN_TTL_MS) {
    r.status = "failed";
    r.detail = "the laptop did not pick it up";
  }
  return Response.json({ request: r }, { headers: { "Cache-Control": "no-store" } });
}
