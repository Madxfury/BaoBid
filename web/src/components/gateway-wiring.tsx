"use client";

import { busy, WiringFrame, type Wire } from "./wiring-kit";

/*
 * The gateway, pin to pin: an ESP32-WROOM-32 DevKit (CH340 USB) with the
 * pins set in gateway/baobid_gateway/config.h. The slide switch feeds only
 * the OLED and the buzzer; the ESP32 itself always runs from USB. Signal
 * wires run with data at the moments of the shared bid replay when the
 * gateway uses them: the lot opening, and the bid it accepts.
 */

const ROW = (r: number) => 110 + r * 34; // DevKit header rows, 0..14
const GL = 420; // left pads
const GR = 640; // right pads

const RED = "#e5484d";
const GND = "#8b90a5";
const PWR = "#f08c2e";

const LEFT_PINS = [
  "EN",
  "VP",
  "VN",
  "D34",
  "D35",
  "D32",
  "D33",
  "D25",
  "D26",
  "D27",
  "D14",
  "D12",
  "D13",
  "GND",
  "VIN",
];
const RIGHT_PINS = [
  "D23",
  "D22",
  "TX0",
  "RX0",
  "D21",
  "D19",
  "D18",
  "D5",
  "TX2",
  "RX2",
  "D4",
  "D2",
  "D15",
  "GND",
  "3V3",
];
const USED_LEFT = new Set([7, 8, 9, 13]);
const USED_RIGHT = new Set([1, 4, 13, 14]);

const OLED_ON = [
  [0, 500],
  [5800, 6300],
];

const WIRES: Wire[] = [
  {
    n: 1,
    from: "GPIO25 (D25)",
    to: "green LED +",
    note: "bid accepted",
    color: "#30a46c",
    pts: [
      [GL, ROW(7)],
      [214, ROW(7)],
    ],
    badge: 0,
    on: [[5800, 6600]],
    part: { kind: "resistor", at: [330, ROW(7)], label: "330 Ω" },
  },
  {
    n: 2,
    from: "green LED −",
    to: "GND (left)",
    note: "ground rail",
    color: GND,
    pts: [
      [186, ROW(7)],
      [100, ROW(7)],
      [100, ROW(13)],
      [GL, ROW(13)],
    ],
    badge: 1,
  },
  {
    n: 3,
    from: "GPIO26 (D26)",
    to: "red LED +",
    note: "",
    color: RED,
    pts: [
      [GL, ROW(8)],
      [214, ROW(8)],
    ],
    badge: 0,
    part: { kind: "resistor", at: [372, ROW(8)], label: "330 Ω" },
  },
  {
    n: 4,
    from: "red LED −",
    to: "ground rail",
    note: "",
    color: GND,
    pts: [
      [186, ROW(8)],
      [100, ROW(8)],
    ],
    badge: 0,
    dots: [[100, ROW(8)]],
  },
  {
    n: 5,
    from: "GPIO27 (D27)",
    to: "buzzer SIG",
    note: "PWM tone",
    color: "#a26bf5",
    pts: [
      [GL, ROW(9)],
      [300, ROW(9)],
      [300, 456],
      [250, 456],
    ],
    badge: 0,
    on: [
      [0, 300],
      [5800, 6200],
    ],
  },
  {
    n: 6,
    from: "buzzer GND",
    to: "ground rail",
    note: "",
    color: GND,
    pts: [
      [250, 486],
      [340, 486],
      [340, ROW(13)],
    ],
    badge: 0,
    dots: [[340, ROW(13)]],
  },
  {
    n: 7,
    from: "3V3",
    to: "slide switch",
    note: "power for the screen and buzzer",
    color: PWR,
    pts: [
      [GR, ROW(14)],
      [700, ROW(14)],
      [700, 632],
      [740, 632],
    ],
    badge: 0,
  },
  {
    n: 8,
    from: "slide switch",
    to: "OLED VCC",
    note: "switched 3V3",
    color: PWR,
    pts: [
      [830, 632],
      [980, 632],
      [980, 290],
    ],
    badge: 1,
  },
  {
    n: 9,
    from: "slide switch",
    to: "buzzer VCC",
    note: "switched 3V3",
    color: PWR,
    pts: [
      [900, 632],
      [900, 676],
      [285, 676],
      [285, 516],
      [250, 516],
    ],
    badge: 1,
    dots: [[900, 632]],
  },
  {
    n: 10,
    from: "GND (right)",
    to: "OLED GND",
    note: "",
    color: GND,
    pts: [
      [GR, ROW(13)],
      [940, ROW(13)],
      [940, 290],
    ],
    badge: 1,
  },
  {
    n: 11,
    from: "GPIO22 (D22)",
    to: "OLED SCL",
    note: "I2C clock, 400 kHz",
    color: "#f5c542",
    pts: [
      [GR, ROW(1)],
      [900, ROW(1)],
    ],
    badge: 0,
    on: OLED_ON,
  },
  {
    n: 12,
    from: "GPIO21 (D21)",
    to: "OLED SDA",
    note: "I2C data",
    color: "#22b8cf",
    pts: [
      [GR, ROW(4)],
      [900, ROW(4)],
    ],
    badge: 0,
    on: OLED_ON,
  },
];

export function GatewayWiring({ t }: { t: number }) {
  const green = busy(WIRES[0], t);
  const tone = busy(WIRES[4], t);
  return (
    <WiringFrame
      viewBox="0 20 1100 700"
      t={t}
      wires={WIRES}
      label="Gateway wiring: an ESP32 DevKit with the OLED on GPIO21/22 over I2C, the green LED on GPIO25 and the red LED on GPIO26 through 330 Ω, the buzzer on GPIO27; the slide switch feeds 3V3 to the OLED and the buzzer only; the ESP32 runs from USB."
    >
      {/* ---- the ESP32 DevKit ---- */}
      <g>
        <rect
          x={GL - 14}
          y={40}
          width={GR - GL + 28}
          height={600}
          rx={10}
          fill="#10141f"
          stroke="#2f3650"
        />
        <rect x={470} y={50} width={120} height={46} rx={4} fill="#9aa0ad" />
        <text
          x={530}
          y={78}
          textAnchor="middle"
          fill="#2a2d35"
          style={{ fontSize: 10, fontWeight: 700 }}
        >
          ESP32-WROOM-32
        </text>
        <text
          x={530}
          y={330}
          textAnchor="middle"
          className="fill-ink font-bold"
          style={{ fontSize: 16 }}
        >
          ESP32
        </text>
        <text
          x={530}
          y={348}
          textAnchor="middle"
          className="fill-ink-3"
          style={{ fontSize: 11 }}
        >
          DevKit · the gateway
        </text>
        <rect
          x={505}
          y={594}
          width={50}
          height={22}
          rx={3}
          fill="#14161c"
          stroke="#3a3f4b"
        />
        <text
          x={530}
          y={609}
          textAnchor="middle"
          fill="#8a90a0"
          style={{ fontSize: 9 }}
        >
          CH340
        </text>
        <rect x={510} y={628} width={40} height={22} rx={4} fill="#b8bcc6" />
        {LEFT_PINS.map((name, r) => {
          const used = USED_LEFT.has(r);
          return (
            <g key={"l" + r} opacity={used ? 1 : 0.38}>
              <circle
                cx={GL}
                cy={ROW(r)}
                r={6}
                fill={used ? "#e2b84c" : "#6b6040"}
                stroke="#10141f"
                strokeWidth={2}
              />
              <text
                x={GL + 14}
                y={ROW(r) + 4}
                fill="#d6dbe5"
                className="font-mono"
                style={{ fontSize: 11 }}
              >
                {name}
              </text>
            </g>
          );
        })}
        {RIGHT_PINS.map((name, r) => {
          const used = USED_RIGHT.has(r);
          return (
            <g key={"r" + r} opacity={used ? 1 : 0.38}>
              <circle
                cx={GR}
                cy={ROW(r)}
                r={6}
                fill={used ? "#e2b84c" : "#6b6040"}
                stroke="#10141f"
                strokeWidth={2}
              />
              <text
                x={GR - 14}
                y={ROW(r) + 4}
                textAnchor="end"
                fill="#d6dbe5"
                className="font-mono"
                style={{ fontSize: 11 }}
              >
                {name}
              </text>
            </g>
          );
        })}
        <text
          x={530}
          y={706}
          textAnchor="middle"
          className="fill-ink-3"
          style={{ fontSize: 11 }}
        >
          USB (CH340) to the laptop: power and serial, 115200
        </text>
      </g>

      {/* ---- LEDs ---- */}
      {[
        [ROW(7), "green", green ? "#3ddc84" : "#163d27"],
        [ROW(8), "red", "#5a1f24"],
      ].map(([y, name, fill]) => (
        <g key={name as string}>
          {name === "green" && green ? (
            <circle
              cx={200}
              cy={y as number}
              r={24}
              fill="#3ddc84"
              opacity={0.22}
            />
          ) : null}
          <circle
            cx={200}
            cy={y as number}
            r={12}
            fill={fill as string}
            className="transition-colors duration-150"
          />
          <text
            x={90}
            y={(y as number) + 4}
            textAnchor="end"
            className="fill-ink-2"
            style={{ fontSize: 12 }}
          >
            {name} LED
          </text>
        </g>
      ))}

      {/* ---- buzzer ---- */}
      <g>
        <rect
          x={130}
          y={436}
          width={120}
          height={96}
          rx={10}
          fill="#22252d"
          stroke={tone ? "#a26bf5" : "#3a3f4b"}
          strokeWidth={tone ? 2 : 1}
        />
        <circle cx={172} cy={484} r={22} fill="#111318" stroke="#3a3f4b" />
        <circle cx={172} cy={484} r={4} fill="#3a3f4b" />
        {[
          [456, "SIG"],
          [486, "GND"],
          [516, "VCC"],
        ].map(([y, label]) => (
          <g key={label}>
            <circle cx={250} cy={y as number} r={4.5} fill="#e2b84c" />
            <text
              x={240}
              y={(y as number) + 4}
              textAnchor="end"
              fill="#d6dbe5"
              className="font-mono"
              style={{ fontSize: 10 }}
            >
              {label}
            </text>
          </g>
        ))}
        <text
          x={190}
          y={426}
          textAnchor="middle"
          className="fill-ink-2"
          style={{ fontSize: 12 }}
        >
          passive buzzer
        </text>
      </g>

      {/* ---- slide switch ---- */}
      <g>
        <rect
          x={740}
          y={612}
          width={90}
          height={40}
          rx={8}
          fill="#22252d"
          stroke="#3a3f4b"
        />
        <rect x={770} y={624} width={30} height={14} rx={3} fill="#0d0f14" />
        <rect x={784} y={625} width={14} height={12} rx={2} fill="#9aa1b5" />
        <text
          x={785}
          y={604}
          textAnchor="middle"
          className="fill-ink-2"
          style={{ fontSize: 12 }}
        >
          slide switch
        </text>
      </g>

      {/* ---- OLED ---- */}
      <g>
        <text
          x={990}
          y={100}
          textAnchor="middle"
          className="fill-ink-3"
          style={{ fontSize: 11 }}
        >
          OLED SH1106 128×64 · 0x3C
        </text>
        <rect
          x={900}
          y={110}
          width={180}
          height={180}
          rx={10}
          fill="#16204a"
          stroke="#2c3a7a"
        />
        <rect x={948} y={132} width={118} height={84} rx={4} fill="#03050d" />
        <text
          x={1007}
          y={168}
          textAnchor="middle"
          fill="#7fd4ff"
          className="font-mono"
          style={{ fontSize: 11 }}
        >
          {t >= 5800 ? "TAG 1 LEADS" : "LOT 24"}
        </text>
        <text
          x={1007}
          y={188}
          textAnchor="middle"
          fill="#4f7d99"
          className="font-mono"
          style={{ fontSize: 10 }}
        >
          {t >= 5800 ? "1600" : "1500"}
        </text>
        {[
          [ROW(1), "SCL"],
          [ROW(4), "SDA"],
        ].map(([y, label]) => (
          <g key={label}>
            <circle cx={900} cy={y as number} r={5} fill="#e2b84c" />
            <text
              x={912}
              y={(y as number) + 4}
              fill="#d6dbe5"
              className="font-mono"
              style={{ fontSize: 11 }}
            >
              {label}
            </text>
          </g>
        ))}
        {[
          [940, "GND"],
          [980, "VCC"],
        ].map(([x, label]) => (
          <g key={label}>
            <circle cx={x as number} cy={290} r={5} fill="#e2b84c" />
            <text
              x={x as number}
              y={278}
              textAnchor="middle"
              fill="#d6dbe5"
              className="font-mono"
              style={{ fontSize: 10 }}
            >
              {label}
            </text>
          </g>
        ))}
      </g>
    </WiringFrame>
  );
}
