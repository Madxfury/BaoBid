import { connection } from "next/server";
import { getItem } from "@/lib/item-store";
import { getLive, pushLines } from "@/lib/live-store";
import type { LiveResponse } from "@/lib/live";
import { isOperator } from "@/lib/operator-auth";

const noStore = { "Cache-Control": "no-store" };

/**
 * The live auction, for the live screen and the admin. Anonymous: bids name only TAG 1 or TAG 2.
 * Screens poll it four times a second while a lot is open and once a second otherwise. It is
 * never cached, not even for a second at Vercel's edge, which could show a bid a second late.
 */
export async function GET() {
  await connection(); // always run on request, never prerendered at build time
  const live = await getLive();
  const feed = live.feed;
  const itemId = live.state.lot?.itemId;
  const item = itemId ? await getItem(itemId) : null;
  const body: LiveResponse = {
    ...live,
    feed,
    nowMs: Date.now(),
    item: item ? { id: item.id, description: item.description, image: item.image } : null,
  };
  return Response.json(body, { headers: noStore });
}

/** From the laptop: { sentMs, lines: [{ atMs, text }] }, gateway lines and notes as they happen. */
export async function POST(req: Request) {
  if (!(await isOperator(req))) return Response.json({ error: "unauthorized" }, { status: 401 });
  const b = (await req.json().catch(() => null)) as { sentMs?: unknown; lines?: unknown } | null;
  if (!b || typeof b.sentMs !== "number" || !Array.isArray(b.lines) || b.lines.length > 500) {
    return Response.json({ error: "send { sentMs, lines }" }, { status: 400 });
  }
  const lines = b.lines
    .filter((l): l is { atMs: number; text: string } => typeof l?.atMs === "number" && typeof l?.text === "string")
    .map((l) => ({ atMs: l.atMs, text: l.text.slice(0, 300) }));
  const live = await pushLines(lines, Date.now() - b.sentMs);
  return Response.json({ seq: live.seq }, { headers: noStore });
}
