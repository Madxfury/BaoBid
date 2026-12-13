"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { useOledReplay } from "@/components/oled-replay";

/*
 * The gateway, its OLED replaying a lot from switch-on to paid: lot 13 on
 * Sepolia, won and paid by TAG 1 at 1500. The frames are the gateway
 * firmware's own drawing code (gateway/baobid_gateway/gw_screen.h), rendered
 * by gateway/preview/preview.c ("replay" scene).
 *
 * The firmware draws its screens 3 rows higher (GW_LIFT), because the real
 * gateway's case window is centred on row 29, not 32. This photo shows the
 * whole panel, so the frames are moved back down here to sit in the middle,
 * with no empty band along the bottom.
 */
const CENTRE_ROWS = 2;

export function GatewayPhoto() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const paused = useRef(false);
  const [playing, setPlaying] = useState(true);
  useOledReplay(canvas, "/screens/gateway-lot13.bin", { shiftRows: CENTRE_ROWS, paused });

  return (
    <figure className="min-w-0">
      <div className="relative">
        <Image
          src="/images/gateway-photo.webp"
          alt="The BaoBid gateway, its screen replaying lot 13: the bids, sold to TAG 1, then paid from TAG 1"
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
        <span>Gateway screen: lot 13, drawn by the gateway firmware&apos;s own code</span>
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
