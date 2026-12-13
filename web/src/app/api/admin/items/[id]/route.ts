import { isAdmin, unauthorized } from "@/lib/admin-auth";
import { deleteItem, updateItem } from "@/lib/item-store";
import { checkItem } from "@/lib/items";

const noStore = { "Cache-Control": "no-store" };
const notFound = () => Response.json({ error: "No such item." }, { status: 404, headers: noStore });

export async function PUT(req: Request, ctx: RouteContext<"/api/admin/items/[id]">) {
  if (!isAdmin(req)) return unauthorized();
  const id = Number((await ctx.params).id);
  const checked = checkItem(await req.json().catch(() => ({})));
  if ("error" in checked) return Response.json(checked, { status: 400, headers: noStore });
  const item = Number.isInteger(id) ? await updateItem(id, checked.item) : null;
  return item ? Response.json(item, { headers: noStore }) : notFound();
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/admin/items/[id]">) {
  if (!isAdmin(req)) return unauthorized();
  const id = Number((await ctx.params).id);
  return Number.isInteger(id) && (await deleteItem(id)) ? Response.json({ deleted: id }, { headers: noStore }) : notFound();
}
