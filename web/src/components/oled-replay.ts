"use client";

import { type RefObject, useEffect } from "react";

/*
 * Plays recorded OLED frames on a 128x64 canvas. The frames come from the
 * firmware's own drawing code, rendered on a desktop by tag/dabao/preview and
 * gateway/preview (one frame per 40 ms) and gzipped: 1024 bytes a frame,
 * eight rows of 128 columns, one bit a pixel, as the panel takes them.
 */
const FRAME_MS = 40;
const cache = new Map<string, Promise<Uint8Array>>();

function loadFrames(url: string): Promise<Uint8Array> {
  let p = cache.get(url);
  if (!p) {
    p = fetch(url).then(async (res) => {
      if (!res.ok || !res.body) throw new Error(`screen frames: ${res.status}`);
      const raw = await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
      return new Uint8Array(raw);
    });
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return p;
}

/**
 * Replays `url` on the canvas, looping, while it is on screen. `shiftRows` moves
 * the picture down. With reduced motion, or while `paused` is set, it holds a
 * still: the last frame. Dispatch a "playbackchange" event on the canvas after
 * changing `paused`.
 */
export function useOledReplay(
  canvas: RefObject<HTMLCanvasElement | null>,
  url: string,
  { shiftRows = 0, paused }: { shiftRows?: number; paused?: RefObject<boolean> } = {},
) {
  useEffect(() => {
    const screen = canvas.current;
    const context = screen?.getContext("2d", { alpha: false });
    if (!screen || !context) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const pixels = context.createImageData(128, 64);
    let frames: Uint8Array | null = null;
    let count = 0;
    let index = 0;
    let raf = 0;
    let last = 0;
    let visible = false;
    let gone = false;

    function paint(i: number) {
      const fb = frames!.subarray(i * 1024, i * 1024 + 1024);
      for (let y = 0; y < 64; y++)
        for (let x = 0; x < 128; x++) {
          const sy = y - shiftRows;
          const on = sy >= 0 && sy < 64 && fb[(sy >> 3) * 128 + x] & (1 << (sy & 7));
          const p = (y * 128 + x) * 4;
          pixels.data[p] = on ? 0 : 3;
          pixels.data[p + 1] = on ? 201 : 7;
          pixels.data[p + 2] = on ? 255 : 11;
          pixels.data[p + 3] = 255;
        }
      context!.putImageData(pixels, 0, 0);
      screen!.style.opacity = "1";
    }

    const still = () => reduced.matches || paused?.current;

    function tick(t: number) {
      if (gone || still() || document.hidden || !visible) return;
      if (!last) last = t;
      const steps = Math.floor((t - last) / FRAME_MS);
      if (steps > 0) {
        last += steps * FRAME_MS;
        index = (index + Math.min(steps, 5)) % count;
        paint(index);
      }
      raf = requestAnimationFrame(tick);
    }

    function restart() {
      if (!frames) return;
      cancelAnimationFrame(raf);
      last = 0;
      if (reduced.matches) index = count - 1;
      paint(index);
      raf = requestAnimationFrame(tick);
    }

    const seen = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      restart();
    });
    seen.observe(screen);

    loadFrames(url)
      .then((f) => {
        if (gone) return;
        frames = f;
        count = Math.floor(f.length / 1024);
        restart();
      })
      .catch(() => undefined); // no frames: the photo shows on its own

    document.addEventListener("visibilitychange", restart);
    reduced.addEventListener("change", restart);
    screen.addEventListener("playbackchange", restart);
    return () => {
      gone = true;
      cancelAnimationFrame(raf);
      seen.disconnect();
      document.removeEventListener("visibilitychange", restart);
      reduced.removeEventListener("change", restart);
      screen.removeEventListener("playbackchange", restart);
    };
  }, [canvas, url, shiftRows, paused]);
}
