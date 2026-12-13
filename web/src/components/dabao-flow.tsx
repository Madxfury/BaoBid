"use client";

import { useEffect, useRef, useState } from "react";

/*
 * One bid, end to end, played on a loop: where every message travels inside
 * TAG 1 and out to the chain, and which part of the Dabao's Baochip-1x does
 * what. Blue packets are plain messages anyone on the way could read; gold
 * ones carry a signature made inside the Dabao, which nothing after it can
 * change without the contract rejecting it.
 */

const CYCLE = 11_000;

type Box = { x: number; y: number; w: number; h: number };
type NodeId =
  "button" | "oled" | "dabao" | "xiao" | "gateway" | "console" | "chain";
type Layout = {
  w: number;
  h: number;
  font: number;
  tag: Box;
  nodes: Record<NodeId, Box>;
  legend?: { x: number; y: number };
};

const WIDE: Layout = {
  w: 1200,
  h: 432,
  font: 1.12,
  tag: { x: 12, y: 8, w: 860, h: 272 },
  nodes: {
    button: { x: 34, y: 44, w: 150, h: 80 },
    oled: { x: 34, y: 146, w: 150, h: 80 },
    dabao: { x: 236, y: 44, w: 344, h: 172 },
    xiao: { x: 690, y: 86, w: 160, h: 88 },
    gateway: { x: 980, y: 86, w: 190, h: 88 },
    console: { x: 980, y: 320, w: 190, h: 88 },
    chain: { x: 690, y: 320, w: 160, h: 88 },
  },
  legend: { x: 40, y: 334 },
};

const TALL: Layout = {
  w: 600,
  h: 1160,
  font: 1.45,
  tag: { x: 12, y: 14, w: 576, h: 640 },
  nodes: {
    button: { x: 36, y: 60, w: 250, h: 96 },
    oled: { x: 314, y: 60, w: 250, h: 96 },
    dabao: { x: 100, y: 196, w: 400, h: 200 },
    xiao: { x: 160, y: 516, w: 280, h: 104 },
    gateway: { x: 160, y: 720, w: 280, h: 104 },
    console: { x: 160, y: 880, w: 280, h: 104 },
    chain: { x: 160, y: 1040, w: 280, h: 104 },
  },
};

type P = [number, number];

/** A straight or elbowed line from the edge of one box to the facing edge of the other. */
function link(a: Box, b: Box): P[] {
  const overlapX = [Math.max(a.x, b.x), Math.min(a.x + a.w, b.x + b.w)];
  const overlapY = [Math.max(a.y, b.y), Math.min(a.y + a.h, b.y + b.h)];
  if (overlapY[0] < overlapY[1] && (a.x + a.w <= b.x || b.x + b.w <= a.x)) {
    const y = (overlapY[0] + overlapY[1]) / 2;
    return a.x < b.x
      ? [
          [a.x + a.w, y],
          [b.x, y],
        ]
      : [
          [a.x, y],
          [b.x + b.w, y],
        ];
  }
  if (overlapX[0] < overlapX[1]) {
    const x = (overlapX[0] + overlapX[1]) / 2;
    return a.y < b.y
      ? [
          [x, a.y + a.h],
          [x, b.y],
        ]
      : [
          [x, a.y],
          [x, b.y + b.h],
        ];
  }
  // diagonal neighbours: out of the side, then down
  const start: P =
    a.x < b.x ? [a.x + a.w, a.y + a.h / 2] : [a.x, a.y + a.h / 2];
  const end: P = [b.x + b.w / 2, b.y < a.y ? b.y + b.h : b.y];
  return [start, [end[0], start[1]], end];
}

function pointAt(points: P[], f: number): P {
  const lengths = points
    .slice(1)
    .map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]));
  let d = Math.min(Math.max(f, 0), 1) * lengths.reduce((s, l) => s + l, 0);
  for (let i = 0; i < lengths.length; i++) {
    if (d <= lengths[i] || i === lengths.length - 1) {
      const t = lengths[i] ? d / lengths[i] : 0;
      return [
        points[i][0] + (points[i + 1][0] - points[i][0]) * t,
        points[i][1] + (points[i + 1][1] - points[i][1]) * t,
      ];
    }
    d -= lengths[i];
  }
  return points[points.length - 1];
}

type Hop = {
  from: NodeId;
  to: NodeId;
  start: number;
  end: number;
  label: string;
  kind: "plain" | "press" | "signed";
};

const HOPS: Hop[] = [
  {
    from: "gateway",
    to: "xiao",
    start: 0,
    end: 800,
    label: "LOT 24 · 1500",
    kind: "plain",
  },
  {
    from: "xiao",
    to: "dabao",
    start: 800,
    end: 1500,
    label: "LOT 24 · 1500",
    kind: "plain",
  },
  {
    from: "dabao",
    to: "oled",
    start: 1600,
    end: 2300,
    label: "draw 1600",
    kind: "plain",
  },
  {
    from: "button",
    to: "dabao",
    start: 2600,
    end: 3200,
    label: "press",
    kind: "press",
  },
  {
    from: "dabao",
    to: "xiao",
    start: 5000,
    end: 5800,
    label: "BID 1600 + sig",
    kind: "signed",
  },
  {
    from: "xiao",
    to: "gateway",
    start: 5800,
    end: 6700,
    label: "BID 1600 + sig",
    kind: "signed",
  },
  {
    from: "gateway",
    to: "console",
    start: 6700,
    end: 7500,
    label: "BID 1600 + sig",
    kind: "signed",
  },
  {
    from: "console",
    to: "chain",
    start: 7500,
    end: 8400,
    label: "closeLot",
    kind: "signed",
  },
];

const LINKS: { a: NodeId; b: NodeId; label: string; sub: string }[] = [
  { a: "button", b: "dabao", label: "GPIO", sub: "PB4" },
  { a: "dabao", b: "oled", label: "I2C", sub: "400 kHz" },
  { a: "dabao", b: "xiao", label: "UART", sub: "115200" },
  { a: "xiao", b: "gateway", label: "BLE", sub: "Nordic UART" },
  { a: "gateway", b: "console", label: "USB", sub: "serial" },
  { a: "console", b: "chain", label: "RPC", sub: "Sepolia" },
];

/* What a serial monitor on each hop would print for this bid, in the firmware's own line formats. */
const LOG: {
  at: number;
  who: string;
  line: string;
  kind: "plain" | "press" | "signed" | "chip" | "ok";
}[] = [
  {
    at: 0,
    who: "gateway → TAG 1",
    line: "LOT 24 1500 100 Lot 24",
    kind: "plain",
  },
  {
    at: 800,
    who: "XIAO → Dabao",
    line: "UART  LOT 24 1500 100 Lot 24",
    kind: "plain",
  },
  {
    at: 1600,
    who: "Dabao → OLED",
    line: "I2C 0x3C  next bid 1600, press BID",
    kind: "plain",
  },
  { at: 2600, who: "PB4", line: "press  cpu=1 bio=1", kind: "press" },
  {
    at: 3200,
    who: "keccak",
    line: "Bid(lotId 24, amountWei 1.6e15) → digest 9c41…e07b",
    kind: "chip",
  },
  {
    at: 4100,
    who: "vault/PKE",
    line: "sign secp256k1  7 ms  low-s",
    kind: "chip",
  },
  {
    at: 5000,
    who: "TAG 1 → gateway",
    line: "BID 24 1600 7 3f9a…c1d2",
    kind: "signed",
  },
  {
    at: 6700,
    who: "gateway → laptop",
    line: "USB  BID 24 1600 TAG 1 sig 3f9a…c1d2",
    kind: "signed",
  },
  {
    at: 7500,
    who: "laptop → Sepolia",
    line: "closeLot(24, 1600, sig)",
    kind: "signed",
  },
  {
    at: 8400,
    who: "contract",
    line: "signer 0xDa75…3B3C = TAG 1  ✓",
    kind: "ok",
  },
];

const LOG_COLOR = {
  plain: "text-ink-2",
  press: "text-live",
  signed: "text-paddle",
  chip: "text-paddle",
  ok: "text-live",
} as const;

function Monitor({ t }: { t: number }) {
  const shown = LOG.filter((l) => t >= l.at);
  return (
    <div className="flex h-full flex-col overflow-hidden rounded-panel border border-line bg-[#070a15]">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <span className="font-mono text-xs text-ink-3">
          serial · one bid, every hop
        </span>
        <span className="flex items-center gap-1.5 font-mono text-xs text-ink-3">
          <span
            className="size-1.5 animate-pulse rounded-full bg-live"
            aria-hidden
          />
          replay
        </span>
      </div>
      <ol
        className="min-h-[17.5rem] space-y-1.5 px-4 py-3 font-mono text-[0.78rem] leading-5"
        aria-live="off"
      >
        {shown.map((l) => (
          <li
            key={l.at}
            className="grid grid-cols-[4.2rem_minmax(0,1fr)] gap-3 sm:grid-cols-[4.2rem_8.5rem_minmax(0,1fr)]"
          >
            <span className="tabular text-ink-3">
              +{(l.at / 1000).toFixed(3)}
            </span>
            <span className="hidden truncate text-ink-3 sm:block">{l.who}</span>
            <span className={`break-words ${LOG_COLOR[l.kind]}`}>{l.line}</span>
          </li>
        ))}
        <li aria-hidden className="h-5">
          <span className="inline-block h-4 w-2 translate-y-0.5 animate-pulse bg-ink-3" />
        </li>
      </ol>
    </div>
  );
}

export const CORES = [
  {
    id: "trng",
    name: "TRNG",
    body: "512 random bits made the wallet key, once, on first boot",
    on: [] as number[][],
  },
  {
    id: "vault",
    name: "MMU vault",
    body: "the key lives in a page the app code cannot even map",
    on: [[4100, 5000]],
  },
  {
    id: "keccak",
    name: "Keccak engine",
    body: "Ethereum's hash on the chip's SHA3 hardware",
    on: [[3200, 4100]],
  },
  {
    id: "pke",
    name: "PKE",
    body: "secp256k1 signatures in hardware, ~7 ms each",
    on: [[4100, 5000]],
  },
  {
    id: "bio",
    name: "BIO core",
    body: "a second core that independently counts each press",
    on: [[2600, 3200]],
  },
] as const;

const lit = (t: number, ranges: readonly (readonly number[])[]) =>
  ranges.some(([a, b]) => t >= a && t < b);

/** The shared clock of the diagram, paused while it is off screen; frozen when motion is reduced. */
export function useFlowClock(ref: React.RefObject<HTMLElement | null>) {
  const [t, setT] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const still = requestAnimationFrame(() => setT(8600));
      return () => cancelAnimationFrame(still);
    }
    let visible = false;
    let raf = 0;
    let last = performance.now();
    let clock = 0;
    let shown = -1;
    const tick = (now: number) => {
      clock = (clock + Math.min(now - last, 100)) % CYCLE;
      last = now;
      // about 40 frames a second is plenty for this and keeps the page light
      if (Math.abs(clock - shown) >= 24 || clock < shown) {
        shown = clock;
        setT(clock);
      }
      raf = visible ? requestAnimationFrame(tick) : 0;
    };
    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible && !raf) {
        last = performance.now();
        raf = requestAnimationFrame(tick);
      }
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [ref]);
  return t;
}

function useLayout() {
  const [tall, setTall] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const update = () => setTall(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return tall ? TALL : WIDE;
}

const NODE_TEXT: Record<
  Exclude<NodeId, "dabao">,
  { title: string; sub: string }
> = {
  button: { title: "BID button", sub: "the only way to bid" },
  oled: { title: "Screen", sub: "" },
  xiao: { title: "XIAO ESP32-C3", sub: "Bluetooth relay" },
  gateway: { title: "Gateway", sub: "runs the room" },
  console: { title: "Laptop", sub: "posts to Sepolia" },
  chain: { title: "Contract", sub: "Ethereum Sepolia" },
};

export function DabaoFlow({ t }: { t: number }) {
  const L = useLayout();
  const f = L.font;
  const n = L.nodes;
  const signing = t >= 3200 && t < 5000;
  const verified = t >= 8400;
  const oledText =
    t < 2300
      ? t < 1500
        ? "waiting…"
        : "LOT 24 1500"
      : t < 5000
        ? "BID → 1600"
        : "YOU LEAD";

  const active = (id: NodeId) =>
    HOPS.some(
      (h) => (h.from === id || h.to === id) && t >= h.start && t < h.end + 250,
    ) ||
    (id === "dabao" && signing) ||
    (id === "chain" && verified);

  return (
    <svg
      viewBox={`0 0 ${L.w} ${L.h}`}
      className="h-auto w-full select-none"
      role="img"
      aria-label="How a bid travels: the BID button and screen are wired to the Dabao, which signs the bid; the XIAO relays it over Bluetooth to the gateway, the laptop posts it to the contract on Sepolia."
    >
      {/* the TAG's case */}
      <rect
        {...rect(L.tag)}
        rx={22}
        className="fill-surface/40 stroke-line-strong"
        strokeDasharray="6 6"
        strokeWidth={1.5}
      />
      <text
        x={L.tag.x + 18}
        y={L.tag.y + 22 * f}
        className="fill-ink-3 text-[12px] font-semibold uppercase tracking-[0.16em]"
        style={{ fontSize: 12 * f }}
      >
        TAG 1
      </text>

      {/* links, with their protocol */}
      {LINKS.map((l) => {
        const pts = link(n[l.a], n[l.b]);
        const busy = HOPS.some(
          (h) =>
            ((h.from === l.a && h.to === l.b) ||
              (h.from === l.b && h.to === l.a)) &&
            t >= h.start &&
            t < h.end,
        );
        const mid = pointAt(pts, 0.5);
        const vertical = Math.abs(pts[0][0] - pts[pts.length - 1][0]) < 1;
        return (
          <g key={l.a + l.b}>
            <polyline
              points={pts.map((p) => p.join(",")).join(" ")}
              fill="none"
              strokeWidth={busy ? 2.5 : 1.5}
              className={`transition-colors duration-300 ${busy ? "stroke-ink-2" : "animate-wire stroke-line-strong"}`}
              strokeDasharray={busy ? undefined : "3 5"}
            />
            <text
              x={vertical ? mid[0] + 12 * f : mid[0]}
              y={vertical ? mid[1] - 2 : mid[1] - 10 * f}
              textAnchor={vertical ? "start" : "middle"}
              className="fill-ink-2 font-semibold"
              style={{ fontSize: 12 * f }}
            >
              {l.label}
            </text>
            <text
              x={vertical ? mid[0] + 12 * f : mid[0]}
              y={vertical ? mid[1] + 13 * f : mid[1] + 19 * f}
              textAnchor={vertical ? "start" : "middle"}
              className="fill-ink-3"
              style={{ fontSize: 11 * f }}
            >
              {l.sub}
            </text>
          </g>
        );
      })}

      {/* the Dabao */}
      <g>
        <rect
          {...rect(n.dabao)}
          rx={14}
          fill="none"
          strokeWidth={signing ? 1.75 : 1.25}
          className={`transition-[stroke,opacity] duration-300 ${signing ? "stroke-paddle" : "stroke-ink-3"}`}
          opacity={signing || active("dabao") ? 1 : 0}
        />
        <image
          href="/images/dabao-board.webp"
          {...rect(inset(n.dabao, 6))}
          preserveAspectRatio="xMidYMid meet"
        />
        <text
          x={n.dabao.x + n.dabao.w / 2}
          y={n.dabao.y + n.dabao.h + 22 * f}
          textAnchor="middle"
          className="fill-ink font-bold"
          style={{ fontSize: 14 * f }}
        >
          Dabao · Baochip-1x
        </text>
        <text
          x={n.dabao.x + n.dabao.w / 2}
          y={n.dabao.y + n.dabao.h + 40 * f}
          textAnchor="middle"
          className="fill-paddle font-mono"
          style={{ fontSize: 11.5 * f }}
          opacity={signing ? 1 : 0}
        >
          {t < 4100
            ? "keccak engine · EIP-712 digest"
            : "PKE · secp256k1 · 7 ms"}
        </text>
      </g>

      {/* the other nodes */}
      {(Object.keys(NODE_TEXT) as Exclude<NodeId, "dabao">[]).map((id) => {
        const b = n[id];
        const on = active(id);
        const pressed = id === "button" && t >= 2600 && t < 3300;
        return (
          <g key={id}>
            <rect
              {...rect(b)}
              rx={14}
              strokeWidth={on ? 2 : 1}
              className={`transition-[stroke] duration-300 ${pressed ? "fill-live/15 stroke-live" : id === "chain" && verified ? "fill-live/10 stroke-live" : on ? "fill-surface-2 stroke-ink-3" : "fill-surface stroke-line"}`}
            />
            <text
              x={b.x + 16 * f}
              y={b.y + (id === "oled" ? 26 : 30) * f}
              className="fill-ink font-bold"
              style={{ fontSize: 14 * f }}
            >
              {NODE_TEXT[id].title}
            </text>
            {id === "oled" ? (
              <g>
                <rect
                  x={b.x + 16 * f}
                  y={b.y + 36 * f}
                  width={b.w - 32 * f}
                  height={24 * f}
                  rx={4}
                  className="fill-[#050814]"
                />
                <text
                  x={b.x + 24 * f}
                  y={b.y + 52.5 * f}
                  className="fill-[#7fd4ff] font-mono font-bold"
                  style={{ fontSize: 12 * f }}
                >
                  {oledText}
                </text>
              </g>
            ) : (
              <text
                x={b.x + 16 * f}
                y={b.y + 52 * f}
                className={
                  id === "chain" && verified
                    ? "fill-live font-semibold"
                    : "fill-ink-3"
                }
                style={{ fontSize: 12 * f }}
              >
                {id === "chain" && verified
                  ? "✓ signer is TAG 1"
                  : NODE_TEXT[id].sub}
              </text>
            )}
          </g>
        );
      })}

      {/* the message in flight: a dot and a short fading trail along the wire */}
      {HOPS.filter((h) => t >= h.start && t < h.end).map((h) => {
        const pts = link(n[h.from], n[h.to]);
        const f0 = (t - h.start) / (h.end - h.start);
        const color =
          h.kind === "signed"
            ? "var(--paddle)"
            : h.kind === "press"
              ? "var(--live)"
              : "var(--cobalt)";
        const trail = [0.16, 0.11, 0.07, 0.035].map((d) =>
          pointAt(pts, f0 - d),
        );
        const [x, y] = pointAt(pts, f0);
        return (
          <g key={h.from + h.to + h.start}>
            {trail.map(([tx, ty], i) => (
              <circle
                key={i}
                cx={tx}
                cy={ty}
                r={(2 + i * 0.9) * f}
                style={{ fill: color }}
                opacity={0.12 + i * 0.12}
              />
            ))}
            <circle
              cx={x}
              cy={y}
              r={12 * f}
              style={{ fill: color }}
              opacity={0.18}
            />
            <circle cx={x} cy={y} r={5.5 * f} style={{ fill: color }} />
          </g>
        );
      })}

      {L.legend ? (
        <g
          transform={`translate(${L.legend.x},${L.legend.y})`}
          style={{ fontSize: 12 }}
        >
          <circle cx={7} cy={7} r={5} className="fill-cobalt" />
          <text x={22} y={12} className="fill-ink-2">
            a plain message
          </text>
          <circle cx={7} cy={35} r={5} className="fill-paddle" />
          <text x={22} y={40} className="fill-ink-2">
            signed inside the Dabao: nothing after it can change it
          </text>
          <circle cx={7} cy={63} r={5} className="fill-live" />
          <text x={22} y={68} className="fill-ink-2">
            a physical press of the BID button
          </text>
        </g>
      ) : null}
    </svg>
  );
}

const rect = (b: Box) => ({ x: b.x, y: b.y, width: b.w, height: b.h });
const inset = (b: Box, d: number): Box => ({
  x: b.x + d,
  y: b.y + d,
  w: b.w - 2 * d,
  h: b.h - 2 * d,
});

/** The whole section: the diagram, what each hop prints, and the parts of the chip at work, on one clock. */
export function DabaoSection() {
  const ref = useRef<HTMLDivElement>(null);
  const t = useFlowClock(ref);
  return (
    <div ref={ref}>
      <div className="rounded-stage border border-line bg-wall/60 p-3 backdrop-blur-sm sm:p-6">
        <DabaoFlow t={t} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <Monitor t={t} />
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-ink-3">
            Inside the Baochip-1x
          </p>
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">
            {CORES.map((c) => {
              const on = lit(t, c.on);
              return (
                <li
                  key={c.id}
                  className={`rounded-xl border p-4 transition-[border-color,background-color] duration-300 ${on ? "border-paddle bg-paddle-soft" : "border-line bg-surface"}`}
                >
                  <span className="flex items-center gap-2 font-bold">
                    <span
                      className={`size-2 rounded-full transition-colors ${on ? "bg-paddle" : "bg-line-strong"}`}
                      aria-hidden
                    />
                    {c.name}
                  </span>
                  <span className="mt-1 block text-sm text-ink-2">
                    {c.body}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
