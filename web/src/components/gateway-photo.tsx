"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Framebuffer, lot11Replay } from "@/lib/oled";

/** The gateway, with its OLED replaying lot 11 using the firmware's own screen layouts. */
export function GatewayPhoto() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const paused = useRef(false);
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    const screen = canvas.current!;
    const context = screen.getContext("2d", { alpha: false });
    if (!context) return;
    const frames = lot11Replay();
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const pixels = context.createImageData(128, 64);
    let index = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function paint(i: number) {
      const f = new Framebuffer();
      frames[i].draw(f);
      for (let y = 0; y < 64; y++)
        for (let x = 0; x < 128; x++) {
          const on = f.fb[y >> 3][x] & (1 << (y & 7));
          const p = (y * 128 + x) * 4;
          pixels.data[p] = on ? 0 : 3;
          pixels.data[p + 1] = on ? 201 : 7;
          pixels.data[p + 2] = on ? 255 : 11;
          pixels.data[p + 3] = 255;
        }
      context!.putImageData(pixels, 0, 0);
      screen.style.opacity = "1";
    }

    function step() {
      paint(index);
      if (paused.current || reduced.matches || document.hidden) return;
      timer = setTimeout(() => {
        index = (index + 1) % frames.length;
        step();
      }, frames[index].ms);
    }

    function restart() {
      clearTimeout(timer);
      if (reduced.matches) index = frames.length - 1; // a representative still: the payment
      step();
    }

    restart();
    document.addEventListener("visibilitychange", restart);
    reduced.addEventListener("change", restart);
    screen.addEventListener("playbackchange", restart);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", restart);
      reduced.removeEventListener("change", restart);
      screen.removeEventListener("playbackchange", restart);
    };
  }, []);

  return (
    <figure className="min-w-0">
      <div className="relative">
        <Image
          src="/images/gateway-cutout.png"
          alt="The BaoBid gateway, its screen replaying lot 11: six bids, sold to TAG 2, then paid by the runner-up TAG 1"
          width={1446}
          height={1088}
          sizes="(min-width: 1280px) 540px, (min-width: 1024px) 45vw, (min-width: 640px) 90vw, 100vw"
          className="h-auto w-full"
          preload
        />
        <canvas
          ref={canvas}
          width={128}
          height={64}
          aria-hidden="true"
          className="pointer-events-none absolute rounded-[1px] opacity-0"
          style={{ left: "14.938%", top: "31.434%", width: "28.008%", height: "17.923%", imageRendering: "pixelated" }}
        />
      </div>
      <figcaption className="mt-3 flex items-center justify-center gap-3 text-xs text-ink-3">
        <span>Gateway screen: lot 11 from Sepolia, replayed with the firmware&apos;s own layouts</span>
        <button
          type="button"
          className="min-h-9 rounded-md px-2 text-ink-2 hover:bg-surface-2"
          aria-label={playing ? "Pause screen replay" : "Play screen replay"}
          onClick={() => {
            paused.current = !paused.current;
            setPlaying(!paused.current);
            canvas.current?.dispatchEvent(new Event("playbackchange"));
          }}
        >
          {playing ? "Pause" : "Play"}
        </button>
      </figcaption>
    </figure>
  );
}
