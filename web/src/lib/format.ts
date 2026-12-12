import { config } from "./config";

/** "0x12ab…9f3c" */
export function shortAddress(address: string, head = 6, tail = 4): string {
  if (address.length <= head + tail + 1) return address;
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}

/** Wei to ETH without floating-point surprises: "0.0015". */
export function formatEth(wei: bigint, maxDecimals = 6): string {
  const negative = wei < 0n;
  const abs = negative ? -wei : wei;
  const whole = abs / 10n ** 18n;
  const frac = (abs % 10n ** 18n).toString().padStart(18, "0").slice(0, maxDecimals).replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

/** Wei to auction price units, as shown on the TAG screens: 1500. */
export function formatUnits(wei: bigint): string {
  return (wei / config.unitWei).toLocaleString("en-US");
}

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** "in 3 hours", "2 minutes ago" */
export function fromNow(targetMs: number, nowMs: number = Date.now()): string {
  const diff = targetMs - nowMs;
  const abs = Math.abs(diff);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (abs < minute) return relative.format(Math.round(diff / 1000), "second");
  if (abs < hour) return relative.format(Math.round(diff / minute), "minute");
  if (abs < day) return relative.format(Math.round(diff / hour), "hour");
  return relative.format(Math.round(diff / day), "day");
}

const dateTime = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

export function shortDateTime(ms: number): string {
  return dateTime.format(new Date(ms));
}

/** "1 min 12 s" */
export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
}
