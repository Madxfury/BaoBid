import { FONT5X7 } from "./font5x7";

/**
 * A 128x64 framebuffer drawn exactly like the gateway firmware's Oled class
 * (gateway/baobid_gateway/oled.h): 8 pages of 128 columns, bit 0 = top pixel.
 */
export class Framebuffer {
  readonly fb = Array.from({ length: 8 }, () => new Uint8Array(128));

  private glyph(ch: string, i: number) {
    let c = ch.charCodeAt(0);
    if (c < 32 || c > 126) c = 63; // '?'
    return i < 5 ? FONT5X7[(c - 32) * 5 + i] : 0;
  }

  static width(s: string) {
    return 6 * s.length;
  }

  text(page: number, x: number, s: string, invert = false) {
    for (const ch of s) {
      for (let i = 0; i < 6 && x < 128; i++, x++) {
        const col = this.glyph(ch, i);
        this.fb[page][x] = invert ? ~col & 0xff : col;
      }
      if (x >= 128) break;
    }
    return x;
  }

  /** Twice-size text over two pages, 12 px per character. */
  big(page: number, x: number, s: string) {
    for (const ch of s) {
      const col0 = [0, 1, 2, 3, 4, 5].map((i) => this.glyph(ch, i));
      for (const col of col0) {
        let v = 0;
        for (let b = 0; b < 8; b++) if (col & (1 << b)) v |= 3 << (2 * b);
        for (let k = 0; k < 2 && x < 128; k++, x++) {
          this.fb[page][x] = v & 0xff;
          this.fb[page + 1][x] = (v >> 8) & 0xff;
        }
      }
      if (x >= 128) break;
    }
    return x;
  }

  fillPage(page: number, v: number) {
    this.fb[page].fill(v);
  }

  // The gateway's screen helpers (baobid_gateway.ino).
  header(left: string, right?: string) {
    this.fillPage(0, 0xff);
    this.text(0, 2, left, true);
    if (right) this.text(0, 126 - Framebuffer.width(right), right, true);
  }
  centered(page: number, s: string, invert = false) {
    const w = Framebuffer.width(s);
    this.text(page, w < 128 ? Math.floor((128 - w) / 2) : 0, s, invert);
  }
  centeredBig(page: number, s: string) {
    const w = 12 * s.length;
    this.big(page, w < 128 ? Math.floor((128 - w) / 2) : 0, s);
  }
}

type Frame = { ms: number; draw: (f: Framebuffer) => void };

const TITLE = "Runner-up test";

/**
 * Lot 11 on Sepolia, replayed with the gateway firmware's own layouts and the
 * values from the live run: six bids (a leading TAG cannot outbid itself, so they
 * alternate), sold to TAG 2, TAG 2 walked away, and the runner-up TAG 1 paid.
 * The pay notes are the ones tools/auctioneer.py sends; the timing is condensed.
 */
export function lot11Replay(): Frame[] {
  const frames: Frame[] = [];
  frames.push({
    ms: 2600,
    draw: (f) => {
      f.header("BaoBid GATEWAY", "v3");
      [["TAG 1", 2], ["TAG 2", 4]].forEach(([name, page]) => {
        const x = f.text(page as number, 0, name as string) + 6;
        f.text(page as number, x, "READY", true);
      });
      f.centered(7, "waiting for a lot");
    },
  });
  // seconds left -> [price, leader] after the bid landed at that second
  const bids = new Map<number, [number, string]>([
    [22, [1100, "TAG 1"]],
    [19, [1200, "TAG 2"]],
    [14, [1300, "TAG 1"]],
    [12, [1400, "TAG 2"]],
    [9, [1500, "TAG 1"]],
    [6, [1600, "TAG 2"]],
  ]);
  let price = 1000;
  let leader: string | null = null;
  for (let left = 25; left >= 1; left--) {
    const bid = bids.get(left);
    if (bid) [price, leader] = bid;
    const p = price, l = leader, s = left;
    frames.push({
      ms: 333,
      draw: (f) => {
        f.header("LOT 11", `0:${String(s).padStart(2, "0")}`);
        f.text(1, 0, TITLE);
        f.centeredBig(3, String(p));
        if (l) f.centered(5, ` ${l} LEADS `, true);
        else f.centered(5, "no bids yet");
        f.text(7, 0, `next ${p + 100}`);
        const r = "T1 ok T2 ok";
        f.text(7, 128 - Framebuffer.width(r), r);
      },
    });
  }
  const sold = (amount: number, tag: string, note: string, ms: number): Frame => ({
    ms,
    draw: (f) => {
      f.header("LOT 11", "SOLD");
      f.text(1, 0, TITLE);
      f.centeredBig(2, String(amount));
      f.centered(4, "to");
      f.centeredBig(5, tag);
      if (note) f.centered(7, note);
    },
  });
  frames.push(sold(1600, "TAG 2", "recording on chain", 1600));
  frames.push(sold(1600, "TAG 2", "TAG 2 walked away", 2400));
  frames.push(sold(1600, "TAG 2", "offering to TAG 1", 1600));
  frames.push(sold(1500, "TAG 1", "", 600));
  frames.push(sold(1500, "TAG 1", "TAG 1: BID to pay", 2000));
  frames.push(sold(1500, "TAG 1", "paying on Sepolia...", 1600));
  frames.push(sold(1500, "TAG 1", "PAID 0.0015 ETH", 3800));
  return frames;
}
