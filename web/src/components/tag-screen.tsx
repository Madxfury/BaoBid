"use client";

import { useEffect, useRef } from "react";
import { Framebuffer } from "@/lib/oled";

/**
 * A TAG's 128x64 screen with an open lot, drawn with the firmware's font:
 * what bidders will see. The title wraps over two rows of 21 characters.
 */
export function TagScreen({
  lot,
  title,
  price,
  step,
  left,
  leader = 0,
  className = "",
}: {
  lot: number | null;
  title: string;
  price: number;
  step: number;
  left: string;
  leader?: number;
  className?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d", { alpha: false });
    if (!ctx) return;
    const f = new Framebuffer();
    f.header(lot === null ? "LOT --" : `LOT ${lot}`, left);
    const t = title.replace(/[^\x20-\x7e]/g, "?");
    f.text(1, 0, t.slice(0, 21));
    f.text(2, 0, t.slice(21, 42));
    f.centeredBig(3, String(price).slice(0, 10));
    if (leader) f.centered(5, ` TAG ${leader} LEADS `, true);
    else f.centered(5, "no bids yet");
    f.text(7, 0, `next ${price + step}`.slice(0, 21));
    const px = ctx.createImageData(128, 64);
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 128; x++) {
        const on = f.fb[y >> 3][x] & (1 << (y & 7));
        const p = (y * 128 + x) * 4;
        px.data[p] = on ? 0 : 3;
        px.data[p + 1] = on ? 201 : 7;
        px.data[p + 2] = on ? 255 : 11;
        px.data[p + 3] = 255;
      }
    ctx.putImageData(px, 0, 0);
  }, [lot, title, price, step, left, leader]);

  return (
    <canvas
      ref={canvas}
      width={128}
      height={64}
      role="img"
      aria-label={`TAG screen: ${title}, ${price}`}
      className={`block aspect-[2/1] w-full rounded-md bg-[#03070b] ${className}`}
      style={{ imageRendering: "pixelated" }}
    />
  );
}
