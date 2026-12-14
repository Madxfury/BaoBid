import { isAdmin, unauthorized } from "@/lib/admin-auth";
import { getItem, getOpenRequest, setOpenRequest } from "@/lib/item-store";
import { OPEN_TTL_MS, type OpenRequest } from "@/lib/items";
import { getLive } from "@/lib/live-store";
import { LAPTOP_TIMEOUT_MS } from "@/lib/live";

const noStore = { "Cache-Control": "no-store" };
const fail = (error: string, status = 409) => Response.json({ error }, { status, headers: noStore });

/** Ask the laptop to open this item as the next lot on the gateway. */
export async function POST(req: Request, ctx: RouteContext<"/api/admin/items/[id]/open">) {
  if (!isAdmin(req)) return unauthorized();
  const item = await getItem(Number((await ctx.params).id));
  if (!item) return fail("No such item.", 404);
  const now = Date.now();
  const live = await getLive();
  if (now - live.state.laptopSeenMs > LAPTOP_TIMEOUT_MS) {
    return fail("The laptop is not connected. Switch it on and check its BaoBid service: tools/auctioneer-service.sh status.");
  }
  if (live.state.lot?.phase === "open") return fail(`Lot ${live.state.lot.id} is still open on the gateway.`);
  const pending = await getOpenRequest();
  if (pending && (pending.status === "waiting" || pending.status === "sent") && now - pending.createdMs < OPEN_TTL_MS) {
    return fail("Another lot is already on its way to the gateway.");
  }
  const r: OpenRequest = {
    id: now,
    itemId: item.id,
    title: item.title,
    startPrice: item.startPrice,
    step: item.step,
    seconds: item.seconds,
    status: "waiting",
    createdMs: now,
    updatedMs: now,
  };
  await setOpenRequest(r);
  return Response.json(r, { status: 201, headers: noStore });
}
