"use client";

import { busy, WiringFrame, type Wire } from "./wiring-kit";

/*
 * TAG 1, pin to pin: the same 15 wires as the build sheet, drawn on the
 * Dabao's real pin-out. The signal wires light up in step with the bid
 * playing in the diagram above (the shared clock `t`); hover a wire, or its
 * row in the list, to pick it out.
 */

const ROW = (r: number) => 80 + r * 32; // Dabao header rows, 0..15
const XROW = (r: number) => 336 + r * 32; // XIAO header rows, 0..6
const DL = 430; // Dabao left pads
const DR = 640; // Dabao right pads

const RED = "#e5484d";
const GND = "#8b90a5";
const PWR = "#f08c2e";

const WIRES: Wire[] = [
  {
    n: 1,
    from: "Battery +",
    to: "XIAO BAT+ (back)",
    note: "",
    color: RED,
    pts: [
      [190, 630],
      [190, 592],
    ],
    badge: 0,
  },
  {
    n: 2,
    from: "Battery −",
    to: "XIAO BAT− (back)",
    note: "",
    color: GND,
    pts: [
      [250, 630],
      [250, 592],
    ],
    badge: 0,
  },
  {
    n: 3,
    from: "XIAO 3V3",
    to: "switch, middle pin",
    note: "power",
    color: PWR,
    pts: [
      [300, XROW(2)],
      [330, XROW(2)],
      [330, 262],
      [245, 262],
      [245, 234],
    ],
    badge: 2,
  },
  {
    n: 4,
    from: "switch, ON pin",
    to: "Dabao VSYS (39)",
    note: "through a Schottky diode",
    color: PWR,
    pts: [
      [275, 190],
      [275, 22],
      [690, 22],
      [690, ROW(1)],
      [DR, ROW(1)],
    ],
    badge: 1,
    b: [560, 22],
    part: { kind: "diode", at: [400, 22], label: "SS14" },
  },
  {
    n: 5,
    from: "XIAO GND",
    to: "Dabao GND (3)",
    note: "common ground",
    color: GND,
    pts: [
      [300, XROW(1)],
      [360, XROW(1)],
      [360, ROW(2)],
      [DL, ROW(2)],
    ],
    badge: 2,
  },
  {
    n: 6,
    from: "Dabao PB14 (15)",
    to: "XIAO D7 RX",
    note: "UART TX, 115200",
    color: "#3e8bff",
    pts: [
      [DL, ROW(14)],
      [300, XROW(6)],
    ],
    badge: 0,
    b: [412, ROW(14)],
    on: [[5000, 5800]],
    part: { kind: "resistor", at: [362, ROW(14)], label: "1 kΩ" },
  },
  {
    n: 7,
    from: "XIAO D6 TX",
    to: "Dabao PB13 (16)",
    note: "UART RX, 115200",
    color: "#a26bf5",
    pts: [
      [140, XROW(6)],
      [100, XROW(6)],
      [100, 704],
      [405, 704],
      [405, ROW(15)],
      [DL, ROW(15)],
    ],
    badge: 2,
    on: [[800, 1500]],
    part: { kind: "resistor", at: [300, 704], label: "1 kΩ" },
  },
  {
    n: 8,
    from: "BID button",
    to: "Dabao PB4 (34)",
    note: "GPIO + BIO core",
    color: "#30a46c",
    pts: [
      [760, ROW(6)],
      [DR, ROW(6)],
    ],
    badge: 0,
    on: [[2600, 3200]],
  },
  {
    n: 9,
    from: "BID button",
    to: "Dabao GND (33)",
    note: "",
    color: GND,
    pts: [
      [DR, ROW(7)],
      [760, ROW(7)],
    ],
    badge: 0,
  },
  {
    n: 10,
    from: "Dabao PB1 (29)",
    to: "LED +",
    note: "status light",
    color: "#e5579a",
    pts: [
      [DR, ROW(11)],
      [790, ROW(11)],
    ],
    badge: 0,
    b: [664, ROW(11)],
    on: [[2600, 3200]],
    part: { kind: "resistor", at: [710, ROW(11)], label: "330 Ω" },
  },
  {
    n: 11,
    from: "LED −",
    to: "Dabao GND (28)",
    note: "",
    color: GND,
    pts: [
      [DR, ROW(12)],
      [790, ROW(12)],
    ],
    badge: 0,
  },
  {
    n: 12,
    from: "Dabao 3V3 (36)",
    to: "OLED VCC",
    note: "screen power",
    color: PWR,
    pts: [
      [DR, ROW(4)],
      [880, ROW(4)],
      [880, 470],
      [920, 470],
    ],
    badge: 0,
  },
  {
    n: 13,
    from: "Dabao PB11 (27)",
    to: "OLED SCL",
    note: "I2C clock, 400 kHz",
    color: "#f5c542",
    pts: [
      [DR, ROW(13)],
      [920, ROW(13)],
    ],
    badge: 0,
    on: [
      [1600, 2300],
      [5000, 5400],
    ],
  },
  {
    n: 14,
    from: "Dabao PB12 (26)",
    to: "OLED SDA",
    note: "I2C data",
    color: "#22b8cf",
    pts: [
      [DR, ROW(14)],
      [920, ROW(14)],
    ],
    badge: 0,
    on: [
      [1600, 2300],
      [5000, 5400],
    ],
  },
  {
    n: 15,
    from: "Dabao GND (25)",
    to: "OLED GND",
    note: "",
    color: GND,
    pts: [
      [DR, ROW(15)],
      [920, ROW(15)],
    ],
    badge: 0,
  },
];

const LEFT_PINS = [
  "PC13",
  "PC12",
  "GND",
  "PC11",
  "PC10",
  "PC9",
  "PC8",
  "GND",
  "PC7",
  "PC3",
  "PC2",
  "PC1",
  "GND",
  "PC0",
  "PB14",
  "PB13",
];
const RIGHT_PINS = [
  "VBUS",
  "VSYS",
  "GND",
  "ON",
  "3V3",
  "PB5",
  "PB4",
  "GND",
  "PB3",
  "PB2",
  "RUN",
  "PB1",
  "GND",
  "PB11",
  "PB12",
  "GND",
];
const USED_LEFT = new Set([2, 14, 15]);
const USED_RIGHT = new Set([1, 4, 6, 7, 11, 12, 13, 14, 15]);
const XIAO_LEFT = ["D0", "D1", "D2", "D3", "D4", "D5", "D6 TX"];
const XIAO_RIGHT = ["5V", "GND", "3V3", "D10", "D9", "D8", "D7 RX"];

export function TagWiring({ t }: { t: number }) {
  return (
    <WiringFrame
      viewBox="70 0 1030 730"
      t={t}
      wires={WIRES}
      label={`TAG 1 wiring: battery to the XIAO; the XIAO's 3V3 through the slide switch and a diode to the Dabao's VSYS; UART between XIAO D6/D7 and Dabao PB13/PB14 through 1 kΩ resistors; the BID button on PB4; the LED on PB1 through 330 Ω; the OLED on PB11/PB12 over I2C.`}
    >
      {/* ---- the Dabao ---- */}
      <g>
        <rect
          x={DL - 14}
          y={44}
          width={DR - DL + 28}
          height={ROW(15) + 34 - 44}
          rx={10}
          fill="#0f2a1c"
          stroke="#2c5a3e"
        />
        <rect x={510} y={30} width={50} height={26} rx={6} fill="#b8bcc6" />
        <text
          x={535}
          y={47}
          textAnchor="middle"
          fill="#2a2d35"
          style={{ fontSize: 9, fontWeight: 700 }}
        >
          USB-C
        </text>
        <rect
          x={505}
          y={296}
          width={60}
          height={60}
          rx={6}
          fill="#14161c"
          stroke="#3a3f4b"
        />
        <text
          x={535}
          y={324}
          textAnchor="middle"
          fill="#cfd3dc"
          style={{ fontSize: 11, fontWeight: 700 }}
        >
          Baochip
        </text>
        <text
          x={535}
          y={340}
          textAnchor="middle"
          fill="#8a90a0"
          style={{ fontSize: 10 }}
        >
          -1x
        </text>
        <text
          x={535}
          y={262}
          textAnchor="middle"
          className="fill-ink font-bold"
          style={{ fontSize: 16 }}
        >
          Dabao
        </text>
        {LEFT_PINS.map((name, r) => {
          const used = USED_LEFT.has(r);
          return (
            <g key={"l" + r} opacity={used ? 1 : 0.38}>
              <circle
                cx={DL}
                cy={ROW(r)}
                r={6}
                fill={used ? "#e2b84c" : "#6b6040"}
                stroke="#0f2a1c"
                strokeWidth={2}
              />
              <text
                x={DL + 14}
                y={ROW(r) + 4}
                fill="#d6dbe5"
                className="font-mono"
                style={{ fontSize: 11 }}
              >
                {r + 1} {name}
              </text>
            </g>
          );
        })}
        {RIGHT_PINS.map((name, r) => {
          const used = USED_RIGHT.has(r);
          return (
            <g key={"r" + r} opacity={used ? 1 : 0.38}>
              <circle
                cx={DR}
                cy={ROW(r)}
                r={6}
                fill={used ? "#e2b84c" : "#6b6040"}
                stroke="#0f2a1c"
                strokeWidth={2}
              />
              <text
                x={DR - 14}
                y={ROW(r) + 4}
                textAnchor="end"
                fill="#d6dbe5"
                className="font-mono"
                style={{ fontSize: 11 }}
              >
                {name} {40 - r}
              </text>
            </g>
          );
        })}
      </g>

      {/* ---- the XIAO ---- */}
      <g>
        <rect
          x={126}
          y={300}
          width={188}
          height={300}
          rx={12}
          fill="#1c2540"
          stroke="#34416a"
        />
        <rect x={196} y={288} width={48} height={22} rx={6} fill="#b8bcc6" />
        <text
          x={220}
          y={432}
          textAnchor="middle"
          className="fill-ink font-bold"
          style={{ fontSize: 14 }}
        >
          XIAO
        </text>
        <text
          x={220}
          y={449}
          textAnchor="middle"
          className="fill-ink-3"
          style={{ fontSize: 11 }}
        >
          ESP32-C3 · BLE
        </text>
        {XIAO_LEFT.map((name, r) => (
          <g key={"xl" + r} opacity={r === 6 ? 1 : 0.38}>
            <rect
              x={134}
              y={XROW(r) - 6}
              width={12}
              height={12}
              rx={3}
              fill="#e2b84c"
            />
            <text
              x={152}
              y={XROW(r) + 4}
              fill="#d6dbe5"
              className="font-mono"
              style={{ fontSize: 11 }}
            >
              {name}
            </text>
          </g>
        ))}
        {XIAO_RIGHT.map((name, r) => (
          <g key={"xr" + r} opacity={[1, 2, 6].includes(r) ? 1 : 0.38}>
            <rect
              x={294}
              y={XROW(r) - 6}
              width={12}
              height={12}
              rx={3}
              fill="#e2b84c"
            />
            <text
              x={288}
              y={XROW(r) + 4}
              textAnchor="end"
              fill="#d6dbe5"
              className="font-mono"
              style={{ fontSize: 11 }}
            >
              {name}
            </text>
          </g>
        ))}
        {[
          [190, "BAT+"],
          [250, "BAT−"],
        ].map(([x, label]) => (
          <g key={label}>
            <rect
              x={(x as number) - 9}
              y={576}
              width={18}
              height={14}
              rx={3}
              fill="none"
              stroke="#e2b84c"
              strokeDasharray="3 2"
            />
            <text
              x={x as number}
              y={570}
              textAnchor="middle"
              fill="#9aa1b5"
              className="font-mono"
              style={{ fontSize: 10 }}
            >
              {label}
            </text>
          </g>
        ))}
      </g>

      {/* ---- switch, battery, button, LED, OLED ---- */}
      <g>
        <rect
          x={205}
          y={190}
          width={90}
          height={44}
          rx={8}
          fill="#22252d"
          stroke="#3a3f4b"
        />
        <rect x={236} y={202} width={30} height={14} rx={3} fill="#0d0f14" />
        <rect x={250} y={203} width={14} height={12} rx={2} fill="#9aa1b5" />
        <text
          x={200}
          y={216}
          textAnchor="end"
          className="fill-ink-2"
          style={{ fontSize: 12 }}
        >
          slide switch
        </text>

        <rect
          x={140}
          y={630}
          width={160}
          height={52}
          rx={10}
          fill="#1d2b3a"
          stroke="#355070"
        />
        <text
          x={220}
          y={655}
          textAnchor="middle"
          className="fill-ink font-bold"
          style={{ fontSize: 13 }}
        >
          LiPo 3.7 V
        </text>
        <text
          x={220}
          y={671}
          textAnchor="middle"
          className="fill-ink-3"
          style={{ fontSize: 11 }}
        >
          1300 mAh
        </text>

        <rect
          x={760}
          y={ROW(6) - 22}
          width={72}
          height={76}
          rx={10}
          fill="#22252d"
          stroke={busy(WIRES[7], t) ? "#30a46c" : "#3a3f4b"}
          strokeWidth={busy(WIRES[7], t) ? 2 : 1}
        />
        <circle
          cx={796}
          cy={ROW(6) + 16}
          r={busy(WIRES[7], t) ? 15 : 17}
          fill="#f2c94c"
          className="transition-all duration-150"
        />
        <text
          x={796}
          y={ROW(6) + 74}
          textAnchor="middle"
          className="fill-ink font-bold"
          style={{ fontSize: 13 }}
        >
          BID button
        </text>

        <g>
          <circle
            cx={808}
            cy={(ROW(11) + ROW(12)) / 2}
            r={16}
            fill={busy(WIRES[9], t) ? "#ff4d4f" : "#5a1f24"}
            className="transition-colors duration-150"
          />
          {busy(WIRES[9], t) ? (
            <circle
              cx={808}
              cy={(ROW(11) + ROW(12)) / 2}
              r={28}
              fill="#ff4d4f"
              opacity={0.25}
            />
          ) : null}
          <line
            x1={790}
            y1={ROW(11)}
            x2={800}
            y2={ROW(11) + 6}
            stroke="#9aa1b5"
          />
          <line
            x1={790}
            y1={ROW(12)}
            x2={800}
            y2={ROW(12) - 6}
            stroke="#9aa1b5"
          />
          <text
            x={834}
            y={(ROW(11) + ROW(12)) / 2 + 4}
            className="fill-ink font-bold"
            style={{ fontSize: 13 }}
          >
            LED
          </text>
        </g>

        <rect
          x={920}
          y={440}
          width={168}
          height={150}
          rx={10}
          fill="#16204a"
          stroke="#2c3a7a"
        />
        <rect x={952} y={452} width={124} height={64} rx={4} fill="#03050d" />
        <text
          x={1014}
          y={480}
          textAnchor="middle"
          fill="#7fd4ff"
          className="font-mono"
          style={{ fontSize: 11 }}
        >
          {t >= 1900 && t < 5100
            ? "BID → 1600"
            : t >= 5100
              ? "YOU LEAD"
              : "LOT 24"}
        </text>
        <text
          x={1014}
          y={500}
          textAnchor="middle"
          fill="#4f7d99"
          className="font-mono"
          style={{ fontSize: 10 }}
        >
          {t >= 1900 && t < 5100 ? "press BID" : "1500"}
        </text>
        {[
          [470, "VCC"],
          [ROW(13), "SCL"],
          [ROW(14), "SDA"],
          [ROW(15), "GND"],
        ].map(([y, label]) => (
          <g key={label}>
            <circle cx={920} cy={y as number} r={5} fill="#e2b84c" />
            <text
              x={932}
              y={(y as number) + 4}
              fill="#d6dbe5"
              className="font-mono"
              style={{ fontSize: 11 }}
            >
              {label}
            </text>
          </g>
        ))}
        <text
          x={1004}
          y={608}
          textAnchor="middle"
          className="fill-ink-3"
          style={{ fontSize: 11 }}
        >
          OLED 128×64 · 0x3C
        </text>
      </g>
    </WiringFrame>
  );
}
