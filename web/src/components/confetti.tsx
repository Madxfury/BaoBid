"use client";

import { useEffect, useRef } from "react";

/**
 * Two party poppers, one from each bottom corner of the screen, fired twice
 * when the component mounts. Gold, champagne and ivory paper that tumbles
 * as it falls. Nothing at all for people who ask for reduced motion.
 */
export function Confetti({ duration = 3600 }: { duration?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = () => {
      c.width = window.innerWidth * dpr;
      c.height = window.innerHeight * dpr;
    };
    size();
    window.addEventListener("resize", size);

    const W = () => c.width;
    const H = () => c.height;
    const colors = ["#f5c542", "#ffd970", "#e8b931", "#fff3cf", "#ffffff", "#c9a227", "#f7e4a8"];
    type Bit = { x: number; y: number; vx: number; vy: number; w: number; h: number; rot: number; vr: number; flip: number; vf: number; color: string; ribbon: boolean };
    const bits: Bit[] = [];

    function pop(fromLeft: boolean, count: number, power: number) {
      for (let i = 0; i < count; i++) {
        // up and inwards, fanned out
        const angle = ((fromLeft ? -58 : -122) + (Math.random() - 0.5) * 34) * (Math.PI / 180);
        const speed = H() * (0.016 + Math.random() * 0.014) * power;
        bits.push({
          x: fromLeft ? W() * 0.02 : W() * 0.98,
          y: H() * 1.02,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          w: (5 + Math.random() * 6) * dpr,
          h: (9 + Math.random() * 9) * dpr,
          rot: Math.random() * Math.PI,
          vr: (Math.random() - 0.5) * 0.3,
          flip: Math.random() * Math.PI,
          vf: 0.08 + Math.random() * 0.18,
          color: colors[(Math.random() * colors.length) | 0],
          ribbon: Math.random() < 0.18,
        });
      }
    }

    pop(true, 160, 1.1);
    pop(false, 160, 1.1);
    const second = setTimeout(() => {
      pop(true, 90, 0.9);
      pop(false, 90, 0.9);
    }, 220);

    const start = performance.now();
    let last = start;
    let frame = 0;
    const gravity = () => H() * 0.00042;

    function draw(t: number) {
      const dt = Math.min(2.5, (t - last) / 16.67);
      last = t;
      const age = t - start;
      ctx!.clearRect(0, 0, W(), H());
      const fade = age > duration - 900 ? Math.max(0, (duration - age) / 900) : 1;
      for (const b of bits) {
        b.vy += gravity() * dt;
        b.vx *= Math.pow(0.985, dt);
        b.vy *= Math.pow(0.985, dt);
        // paper flutters sideways as it falls
        b.x += (b.vx + Math.sin(b.flip) * 0.6 * dpr) * dt;
        b.y += b.vy * dt;
        b.rot += b.vr * dt;
        b.flip += b.vf * dt;
        if (b.y > H() + 40) continue;
        ctx!.save();
        ctx!.globalAlpha = fade;
        ctx!.translate(b.x, b.y);
        ctx!.rotate(b.rot);
        ctx!.scale(1, Math.cos(b.flip));
        ctx!.fillStyle = b.color;
        if (b.ribbon) ctx!.fillRect(-b.w * 0.3, -b.h * 1.4, b.w * 0.6, b.h * 2.8);
        else ctx!.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
        ctx!.restore();
      }
      if (age < duration) frame = requestAnimationFrame(draw);
      else ctx!.clearRect(0, 0, W(), H());
    }
    frame = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(second);
      window.removeEventListener("resize", size);
    };
  }, [duration]);

  return <canvas ref={canvas} aria-hidden className="pointer-events-none fixed inset-0 z-50 size-full" />;
}
