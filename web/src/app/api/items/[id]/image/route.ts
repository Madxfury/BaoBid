import { getItemImage } from "@/lib/item-store";

/** An item's photo. Public: the live screen and the lot pages show it. The ?v= in its URL changes with each new photo. */
export async function GET(_req: Request, ctx: RouteContext<"/api/items/[id]/image">) {
  const id = Number((await ctx.params).id);
  const dataUrl = Number.isInteger(id) ? await getItemImage(id) : null;
  const m = dataUrl?.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
  if (!m) return new Response("no photo", { status: 404 });
  return new Response(Buffer.from(m[2], "base64"), {
    headers: { "Content-Type": m[1], "Cache-Control": "public, max-age=31536000, immutable" },
  });
}
