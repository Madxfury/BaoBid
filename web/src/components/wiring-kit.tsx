"use client";

import { useState, type ReactNode } from "react";

/*
 * The parts every pin-to-pin diagram in the docs shares: numbered wires on
 * a dark board, a dark underlay so crossings read as bridges, signal wires
 * that run with data while the shared clock `t` says they carry some, and a
 * wire list where hovering a row picks its wire out.
 */

export type P = [number, number];
export type Wire = {
  n: number;
  from: string;
  to: string;
  note: string;
  color: string;
  pts: P[]; // in the direction the data flows, for signal wires
  badge: number; // which segment carries the number
  b?: P; // or exactly where
  on?: number[][]; // when it carries data, in clock ms
  dots?: P[]; // where it joins another wire
  part?: {
    kind: "resistor" | "diode";
    at: P;
    label: string;
    vertical?: boolean;
  };
};

export const path = (pts: P[]) =>
  pts.map((p, i) => `${i ? "L" : "M"}${p[0]} ${p[1]}`).join(" ");
export const mid = (a: P, b: P): P => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
export const busy = (w: Wire, t: number) =>
  (w.on ?? []).some(([a, b]) => t >= a && t < b);

export function Part({
  part,
  color,
}: {
  part: NonNullable<Wire["part"]>;
  color: string;
}) {
  const [x, y] = part.at;
  if (part.kind === "diode") {
    return (
      <g transform={`translate(${x},${y})`}>
        <rect
          x={-22}
          y={-8}
          width={44}
          height={16}
          rx={3}
          fill="#1b1d22"
          stroke={color}
          strokeWidth={1.5}
        />
        <rect x={10} y={-8} width={5} height={16} fill="#c9ccd6" />
        <text
          y={-14}
          textAnchor="middle"
          className="fill-ink-3"
          style={{ fontSize: 11 }}
        >
          diode · {part.label}
        </text>
      </g>
    );
  }
  return (
    <g transform={`translate(${x},${y})`}>
      <rect x={-20} y={-7} width={40} height={14} rx={7} fill="#d9c7a0" />
      {[-11, -4, 3].map((bx, i) => (
        <rect
          key={bx}
          x={bx}
          y={-7}
          width={3.5}
          height={14}
          fill={
            (part.label.startsWith("330")
              ? ["#e07b25", "#e07b25", "#7a4a1e"] // orange orange brown
              : ["#7a4a1e", "#111", "#d33"])[i] // brown black red
          }
        />
      ))}
      <rect x={11} y={-7} width={3} height={14} fill="#c9a43b" />
      <text
        y={-13}
        textAnchor="middle"
        className="fill-ink-3"
        style={{ fontSize: 11 }}
      >
        {part.label}
      </text>
    </g>
  );
}

export function WiringFrame({
  viewBox,
  label,
  wires,
  t,
  children,
}: {
  viewBox: string;
  label: string;
  wires: Wire[];
  t: number;
  children: ReactNode;
}) {
  const [pick, setPick] = useState<number | null>(null);
  const dim = (n: number) => pick !== null && pick !== n;

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="rounded-stage border border-line bg-[#0b0e1c]/80 p-3 sm:p-5">
        <svg
          viewBox={viewBox}
          className="h-auto w-full select-none"
          role="img"
          aria-label={label}
        >
          {children}

          {/* ---- the wires: a dark underlay first, so crossings read as bridges ---- */}
          {wires.map((w) => (
            <path
              key={"u" + w.n}
              d={path(w.pts)}
              fill="none"
              stroke="#0b0e1c"
              strokeWidth={9}
              strokeLinejoin="round"
            />
          ))}
          {wires.map((w) => {
            const live = busy(w, t);
            const seg = mid(w.pts[w.badge], w.pts[w.badge + 1]);
            return (
              <g
                key={w.n}
                opacity={dim(w.n) ? 0.15 : 1}
                className="cursor-pointer transition-opacity duration-200"
                onMouseEnter={() => setPick(w.n)}
                onMouseLeave={() => setPick(null)}
              >
                <path
                  d={path(w.pts)}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={14}
                />
                <path
                  d={path(w.pts)}
                  fill="none"
                  stroke={w.color}
                  strokeWidth={live || pick === w.n ? 4 : 2.6}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {live ? (
                  <path
                    d={path(w.pts)}
                    fill="none"
                    stroke="#fff"
                    strokeWidth={2.4}
                    strokeLinecap="round"
                    strokeDasharray="3 13"
                    className="animate-flow"
                    opacity={0.9}
                  />
                ) : null}
                {w.part ? <Part part={w.part} color={w.color} /> : null}
                {(w.dots ?? []).map(([dx, dy]) => (
                  <circle
                    key={`${dx},${dy}`}
                    cx={dx}
                    cy={dy}
                    r={4.5}
                    fill={w.color}
                  />
                ))}
                <g
                  transform={`translate(${w.b ? w.b.join(",") : `${w.part ? seg[0] - 30 : seg[0]},${seg[1]}`})`}
                >
                  <circle
                    r={9.5}
                    fill="#0b0e1c"
                    stroke={w.color}
                    strokeWidth={1.8}
                  />
                  <text
                    y={3.8}
                    textAnchor="middle"
                    fill="#e8ebf2"
                    style={{ fontSize: 10.5, fontWeight: 700 }}
                  >
                    {w.n}
                  </text>
                </g>
              </g>
            );
          })}
        </svg>
      </div>

      <ol
        className="grid gap-x-4 gap-y-0.5 text-sm sm:grid-cols-2 lg:grid-cols-1"
        onMouseLeave={() => setPick(null)}
      >
        {wires.map((w) => {
          const live = busy(w, t);
          return (
            <li
              key={w.n}
              onMouseEnter={() => setPick(w.n)}
              className={`grid cursor-default grid-cols-[1.6rem_minmax(0,1fr)] items-start gap-2 rounded-lg px-2 py-1.5 transition-colors ${pick === w.n || live ? "bg-surface-2" : ""}`}
            >
              <span
                className="mt-0.5 flex size-5 items-center justify-center rounded-full border-2 text-[0.65rem] font-bold text-ink"
                style={{ borderColor: w.color }}
              >
                {w.n}
              </span>
              <span className="min-w-0">
                <span className="block text-ink">
                  {w.from} <span className="text-ink-3">→</span> {w.to}
                </span>
                {w.note || w.part ? (
                  <span className="block text-xs text-ink-3">
                    {[
                      w.part && w.part.kind === "resistor"
                        ? `through ${w.part.label}`
                        : "",
                      w.note,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
