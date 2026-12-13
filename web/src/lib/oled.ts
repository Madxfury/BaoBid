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
