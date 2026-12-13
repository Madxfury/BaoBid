import { getItem, setItemLot } from "./item-store";
import { get, update } from "./kv";
import { applyLine, emptyLive, FEED_MAX, type LiveSnapshot } from "./live";

/*
 * The live auction, as one record in the shared key-value store. Only the
 * laptop writes it, one push at a time; update() still makes sure two
 * pushes that overlap can't undo each other.
 */

const KEY = "baobid:live";

export async function getLive(): Promise<LiveSnapshot> {
  return (await get<LiveSnapshot>(KEY)) ?? emptyLive();
}

/**
 * Lines from the laptop, each with the laptop's own time. `skewMs` turns
 * laptop time into server time, so every screen counts down together.
 */
export async function pushLines(lines: { atMs: number; text: string }[], skewMs: number): Promise<LiveSnapshot> {
  type Seen = { id: number; itemId?: number; phase: string; step?: string } | null;
  let before: Seen = null;
  const live = (await update<LiveSnapshot>(KEY, (old) => {
    const live = old ?? emptyLive();
    const now = Date.now();
    live.state.laptopSeenMs = now;
    const l0 = live.state.lot;
    before = l0 ? { id: l0.id, itemId: l0.itemId, phase: l0.phase, step: l0.chain?.step } : null;
    for (const l of lines) {
      const atMs = Math.min(now, l.atMs + skewMs);
      const ev = applyLine(live.state, l.text, atMs);
      if (ev) live.feed.push({ seq: ++live.seq, ...ev });
    }
    if (live.feed.length > FEED_MAX) live.feed = live.feed.slice(-FEED_MAX);
    if (!lines.length) live.seq++; // a heartbeat still tells the screens the laptop is there
    return live;
  }))!;
  const prev = before as Seen;

  // keep the admin's item in step with its lot
  const lot = live.state.lot;
  if (lot?.itemId && (lot.itemId !== prev?.itemId || lot.phase !== prev?.phase || lot.chain?.step !== prev?.step || lot.id !== prev?.id)) {
    const item = await getItem(lot.itemId);
    if (item) {
      await setItemLot(lot.itemId, {
        id: lot.id,
        status: lot.phase,
        tag: lot.winner?.tag,
        price: lot.winner?.price,
        paid: lot.chain?.step === "paid",
        payUrl: lot.chain?.payUrl,
        atMs: lot.phase === "open" ? lot.openedMs : lot.endsMs,
      });
    }
  }
  return live;
}
