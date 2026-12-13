import { getOpenRequest, setOpenRequest } from "@/lib/item-store";
import type { OpenRequest } from "@/lib/items";
import { isOperator } from "@/lib/operator-auth";

const STATUSES: OpenRequest["status"][] = ["sent", "open", "failed"];

/** From the laptop, about a lot the dashboard asked it to open: { id, status, lot?, detail? } */
export async function POST(req: Request) {
  if (!(await isOperator(req))) return Response.json({ error: "unauthorized" }, { status: 401 });
  const b = (await req.json().catch(() => ({}))) as { id?: number; status?: OpenRequest["status"]; lot?: number; detail?: string };
  const r = await getOpenRequest();
  if (!r || r.id !== b.id) return Response.json({ error: "no such request" }, { status: 404 });
  if (!b.status || !STATUSES.includes(b.status)) return Response.json({ error: "bad status" }, { status: 400 });
  r.status = b.status;
  if (Number.isSafeInteger(b.lot)) r.lot = b.lot;
  r.detail = typeof b.detail === "string" ? b.detail.slice(0, 120) : undefined;
  r.updatedMs = Date.now();
  await setOpenRequest(r);
  return Response.json(r);
}
