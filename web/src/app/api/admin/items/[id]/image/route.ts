import { isAdmin, unauthorized } from "@/lib/admin-auth";
import { setItemImage } from "@/lib/item-store";
import { IMAGE_MAX_CHARS } from "@/lib/items";

const noStore = { "Cache-Control": "no-store" };
const DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;

/** { dataUrl }: a photo the browser already resized. */
export async function PUT(req: Request, ctx: RouteContext<"/api/admin/items/[id]/image">) {
  if (!isAdmin(req)) return unauthorized();
  const b = (await req.json().catch(() => ({}))) as { dataUrl?: unknown };
  if (typeof b.dataUrl !== "string" || !DATA_URL.test(b.dataUrl)) {
    return Response.json({ error: "Send a JPEG, PNG or WebP photo." }, { status: 400, headers: noStore });
  }
  if (b.dataUrl.length > IMAGE_MAX_CHARS) return Response.json({ error: "That photo is too large." }, { status: 413, headers: noStore });
  const item = await setItemImage(Number((await ctx.params).id), b.dataUrl);
  return item ? Response.json(item, { headers: noStore }) : Response.json({ error: "No such item." }, { status: 404, headers: noStore });
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/admin/items/[id]/image">) {
  if (!isAdmin(req)) return unauthorized();
  const item = await setItemImage(Number((await ctx.params).id), null);
  return item ? Response.json(item, { headers: noStore }) : Response.json({ error: "No such item." }, { status: 404, headers: noStore });
}
