"use client";

import Image from "next/image";
import { useRef } from "react";
import { useOledReplay } from "@/components/oled-replay";

/*
 * Where the screen sits in the photos: the OLED's 128x64 panel, centred in
 * the case window (the photos are 708x1607).
 */
const SCREEN = { left: "27.46%", top: "44.65%", width: "45.07%", height: "9.93%" };

/**
 * A TAG, photographed, its screen playing a recorded scene drawn by the TAG
 * firmware's own code. `screen` names a file in public/screens.
 */
export function TagPhoto({
  n,
  screen,
  className = "h-56",
  sizes = "180px",
}: {
  n: number;
  screen: string;
  className?: string;
  sizes?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useOledReplay(canvas, `/screens/${screen}.bin`);
  const photo = n >= 1 && n <= 3 ? n : 1;
  return (
    <div className={`relative aspect-[708/1607] ${className}`}>
      <Image
        src={`/images/tag-${photo}.webp`}
        alt={`TAG ${n}: a BaoBid TAG with its screen, BID button, slide switch and status light`}
        width={708}
        height={1607}
        sizes={sizes}
        className="h-full w-full object-contain"
      />
      <canvas
        ref={canvas}
        width={128}
        height={64}
        aria-hidden="true"
        className="pointer-events-none absolute opacity-0"
        style={{ ...SCREEN, imageRendering: "pixelated" }}
      />
    </div>
  );
}
