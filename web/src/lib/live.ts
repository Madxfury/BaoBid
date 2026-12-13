/*
 * The live auction, as the gateway tells it. The auctioneer's laptop
 * (tools/auctioneer.py with --site) passes on every "GW ..." line the gateway
 * prints over USB, plus a "NOTE ..." line for each step it takes on Sepolia
 * (the hammer, the TAG's payment), and "LINK <lot> <item>" when it opened
 * one of the admin's items as a lot. This file turns those lines into the
 * state the live screen draws and a feed of what happened. Bids name only
 * TAG 1 or TAG 2: bidding is anonymous.
 *
 * The line formats are in gateway/README.md.
 */

export type TagState = "searching" | "linking" | "linked" | "ready" | "off" | "unknown";
export type LotPhase = "open" | "sold" | "unsold" | "cancelled";

export type LiveLot = {
  id: number;
  /** The admin's item this lot was opened from, when it came from the dashboard. */
  itemId?: number;
  title: string;
  startPrice: number;
  step: number;
  seconds: number;
  openedMs: number;
  /** When the countdown reaches zero (server clock). */
  endsMs: number;
  /** The highest accepted bid, or the starting price before any bid. */
  price: number;
  /** 0 = no bids yet. */
  leader: number;
  phase: LotPhase;
  accepted: number;
  refused: number;
  /** Set when sold: who won, for how much (after a runner-up award, the runner-up). */
  winner?: { tag: number; price: number; runnerUp?: boolean };
  /** What happens on Sepolia after the hammer. */
  chain?: { step: "hammer" | "awaiting-pay" | "paid" | "unpaid"; hammerUrl?: string; payUrl?: string; payingTag?: number };
};

export type LiveState = {
  /** When the laptop last sent anything (server clock); 0 = never. */
  laptopSeenMs: number;
  gateway: { version?: string; startedMs?: number };
  /** Every TAG the gateway has mentioned, by number: the room may hold any number of them. */
  tags: Record<string, { state: TagState; rssi?: number }>;
  lot: LiveLot | null;
  /** Lot number → the admin's item it was opened from. */
  itemByLot: Record<string, number>;
};

export type FeedKind = "bid" | "refused" | "lot" | "close" | "tag" | "chain" | "note";
export type FeedEvent = {
  seq: number;
  atMs: number;
  kind: FeedKind;
  text: string;
  lot?: number;
  tag?: number;
  amount?: number;
  url?: string;
};

export type LiveSnapshot = { seq: number; state: LiveState; feed: FeedEvent[] };
/** What GET /api/live returns. */
export type LiveResponse = LiveSnapshot & {
  nowMs: number;
  /** The admin's item behind the open lot, if it came from the dashboard. */
  item: { id: number; description: string; image?: { v: number } } | null;
};

export const FEED_MAX = 200;
/** The laptop counts as connected while it has sent something this recently (it sends at least every 5 s). */
export const LAPTOP_TIMEOUT_MS = 15_000;

export function emptyLive(): LiveSnapshot {
  return {
    seq: 0,
    state: { laptopSeenMs: 0, gateway: {}, tags: {}, lot: null, itemByLot: {} },
    feed: [],
  };
}

const TAG_STATES = ["searching", "linking", "linked", "ready", "off"];
const tag = (s: LiveState, n: string) => (s.tags[String(Number(n))] ??= { state: "unknown" });

/** How many TAGs are ready to bid. */
export const readyTags = (s: LiveState) => Object.values(s.tags).filter((t) => t.state === "ready").length;

/**
 * Apply one line from the laptop to the state. Returns what to add to the
 * feed, if anything. `atMs` is already in server time.
 */
export function applyLine(s: LiveState, line: string, atMs: number): Omit<FeedEvent, "seq"> | null {
  let m: RegExpMatchArray | null;
  const lot = s.lot;

  if ((m = line.match(/^NOTE (.+)$/))) {
    const text = m[1].slice(0, 200);
    const url = text.match(/https:\/\/sepolia\.etherscan\.io\/tx\/0x[0-9a-fA-F]{64}/)?.[0];
    if (lot && lot.phase === "sold") {
      lot.chain ??= { step: "hammer" };
      if (/^hammer: lot \d+ (closed on chain|sent to Sepolia)/.test(text) && url) lot.chain.hammerUrl = url;
      const pay = text.match(/^TAG (\d+): press BID to pay/);
      if (pay) {
        lot.chain.step = "awaiting-pay";
        lot.chain.payingTag = Number(pay[1]);
      }
      if (/^payment from the TAG's own wallet sent/.test(text) && url) lot.chain.payUrl = url;
      if (/^PAID: /.test(text)) {
        lot.chain.step = "paid";
        if (url) lot.chain.payUrl = url;
      }
      if (/^PAYMENT FAILED|did not pay either|No runner-up bid|^settling lot \d+ failed|cannot settle|was not settled on chain|wallet holds|cannot pay either/.test(text)) lot.chain.step = "unpaid";
    }
    return { atMs, kind: url ? "chain" : "note", text, url, lot: lot?.id };
  }

  // from the laptop: this lot was opened from the admin's item
  if ((m = line.match(/^LINK (\d+) (\d+)$/))) {
    const [id, itemId] = [Number(m[1]), Number(m[2])];
    s.itemByLot[id] = itemId;
    const keys = Object.keys(s.itemByLot);
    if (keys.length > 100) delete s.itemByLot[keys[0]];
    if (lot && lot.id === id) lot.itemId = itemId;
    return null;
  }

  // from the laptop: the gateway's USB cable was pulled
  if (line === "GW GONE") {
    s.gateway = {};
    for (const t of Object.values(s.tags)) t.state = "searching";
    s.lot = null;
    return { atMs, kind: "note", text: "Gateway unplugged: waiting for it on USB" };
  }

  if ((m = line.match(/^GW READY baobid-gateway (\S+)/))) {
    s.gateway = { version: m[1], startedMs: atMs };
    for (const t of Object.values(s.tags)) t.state = "searching";
    s.lot = null;
    return { atMs, kind: "note", text: `Gateway started (firmware ${m[1]})` };
  }

  if ((m = line.match(/^GW TAG (\d+) (searching|linking|linked|ready|off)$/))) {
    const t = tag(s, m[1]);
    const before = t.state;
    t.state = m[2] as TagState;
    if (before === m[2]) return null;
    const words: Record<string, string> = { searching: "searching", linking: "connecting", linked: "connected", ready: "ready", off: "switched off" };
    return { atMs, kind: "tag", tag: Number(m[1]), text: `TAG ${m[1]} ${words[m[2]]}` };
  }

  if ((m = line.match(/^GW LINK (\d+) up rssi=(-?\d+)/))) {
    tag(s, m[1]).rssi = Number(m[2]);
    return null;
  }

  if (line.startsWith("GW STATUS ")) {
    for (const [, n, st] of line.matchAll(/\btag(\d+)=(\w+)/g)) {
      if (TAG_STATES.includes(st)) tag(s, n).state = st as TagState;
    }
    return null;
  }

  if ((m = line.match(/^GW LOT (\d+) open price=(\d+) step=(\d+) secs=(\d+) title=(.*)$/))) {
    const id = Number(m[1]);
    const [startPrice, step, seconds] = [Number(m[2]), Number(m[3]), Number(m[4])];
    s.lot = {
      id,
      itemId: s.itemByLot[id],
      title: m[5],
      startPrice,
      step,
      seconds,
      openedMs: atMs,
      endsMs: atMs + seconds * 1000,
      price: startPrice,
      leader: 0,
      phase: "open",
      accepted: 0,
      refused: 0,
    };
    return { atMs, kind: "lot", lot: id, amount: startPrice, text: `Lot ${id} open: ${m[5]}` };
  }

  // the answer to "status": catches the screen up when it starts mid-lot
  if ((m = line.match(/^GW LOT (\d+) (\w+) price=(\d+) step=(\d+) leader=(\d+) left=(\d+) accepted=(\d+) refused=(\d+) title=(.*)$/))) {
    const id = Number(m[1]);
    if (m[2] !== "open") return null;
    if (!lot || lot.id !== id) {
      s.lot = {
        id,
        itemId: s.itemByLot[id],
        title: m[9],
        startPrice: Number(m[3]),
        step: Number(m[4]),
        seconds: Number(m[6]),
        openedMs: atMs,
        endsMs: atMs + Number(m[6]) * 1000,
        price: Number(m[3]),
        leader: Number(m[5]),
        phase: "open",
        accepted: Number(m[7]),
        refused: Number(m[8]),
      };
    } else {
      Object.assign(lot, { price: Number(m[3]), leader: Number(m[5]), endsMs: atMs + Number(m[6]) * 1000 });
    }
    return null;
  }

  if ((m = line.match(/^GW BID (\d+) (\d+) (\d+) ACK( repeat)?$/))) {
    const [id, tag, amount] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (m[4]) return null;
    if (lot && lot.id === id) {
      lot.accepted++;
      if (amount >= lot.price) [lot.price, lot.leader] = [amount, tag];
    }
    return { atMs, kind: "bid", lot: id, tag, amount, text: `TAG ${tag} bids ${amount}` };
  }

  if ((m = line.match(/^GW BID (\d+) (\d+) (\d+) NAK (\w+)(?: (\d+))?$/))) {
    const [id, tag, amount] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (lot && lot.id === id) lot.refused++;
    const why = m[4] === "stale" ? `too late, already ${m[5]}` : m[4] === "leading" ? "already leading"
      : m[4] === "wallet" ? `more than its wallet holds (${(Number(m[5]) / 1e6).toFixed(4)} ETH)` : "lot closed";
    return { atMs, kind: "refused", lot: id, tag, amount, text: `TAG ${tag} bid ${amount} refused: ${why}` };
  }

  if ((m = line.match(/^GW PRICE (\d+) (\d+) leader=(\d+)$/))) {
    if (lot && lot.id === Number(m[1])) [lot.price, lot.leader] = [Number(m[2]), Number(m[3])];
    return null;
  }

  if ((m = line.match(/^GW LEFT (\d+) (\d+)$/))) {
    if (lot && lot.id === Number(m[1]) && lot.phase === "open") lot.endsMs = atMs + Number(m[2]) * 1000;
    return null;
  }

  if ((m = line.match(/^GW CLOSE (\d+) SOLD (\d+) (\d+)$/))) {
    const [id, tag, price] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (lot && lot.id === id) Object.assign(lot, { phase: "sold", price, leader: tag, endsMs: atMs, winner: { tag, price } });
    return { atMs, kind: "close", lot: id, tag, amount: price, text: `Lot ${id} SOLD to TAG ${tag} for ${price}` };
  }

  if ((m = line.match(/^GW CLOSE (\d+) UNSOLD (\d+)$/))) {
    const id = Number(m[1]);
    if (lot && lot.id === id) Object.assign(lot, { phase: "unsold", endsMs: atMs });
    return { atMs, kind: "close", lot: id, text: `Lot ${id} closed unsold: no bids` };
  }

  if ((m = line.match(/^GW CANCEL (\d+)$/))) {
    const id = Number(m[1]);
    if (lot && lot.id === id) Object.assign(lot, { phase: "cancelled", endsMs: atMs });
    return { atMs, kind: "close", lot: id, text: `Lot ${id} called off` };
  }

  if ((m = line.match(/^GW AWARD (\d+) (\d+) (\d+)$/))) {
    const [id, tag, price] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (lot && lot.id === id) {
      Object.assign(lot, { price, leader: tag, winner: { tag, price, runnerUp: true } });
      lot.chain = { ...lot.chain, step: "awaiting-pay", payingTag: tag, payUrl: undefined };
    }
    return { atMs, kind: "close", lot: id, tag, amount: price, text: `Lot ${id} offered to the runner-up, TAG ${tag}, at ${price}` };
  }

  if ((m = line.match(/^GW IDLE (\d+)$/))) {
    if (lot && lot.id === Number(m[1]) && lot.phase !== "open") s.lot = null;
    return null;
  }

  return null;
}
