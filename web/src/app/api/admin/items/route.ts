import { isAdmin, unauthorized } from "@/lib/admin-auth";
import { addItem, listItems } from "@/lib/item-store";
import { checkItem } from "@/lib/items";

const noStore = { "Cache-Control": "no-store" };

export async function GET(req: Request) {
  if (!isAdmin(req)) return unauthorized();
  return Response.json({ items: await listItems() }, { headers: noStore });
}

/** { title, description, startPrice, step, seconds } */
export async function POST(req: Request) {
  if (!isAdmin(req)) return unauthorized();
  const checked = checkItem(await req.json().catch(() => ({})));
  if ("error" in checked) return Response.json(checked, { status: 400, headers: noStore });
  return Response.json(await addItem(checked.item), { status: 201, headers: noStore });
}
