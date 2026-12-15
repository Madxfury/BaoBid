"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { LAPTOP_TIMEOUT_MS, type LiveResponse } from "./live";

/*
 * Server time minus this browser's time, so countdowns agree with the gateway.
 * A slow answer would make the clock look behind, so keep the largest offset
 * of the last few answers (the fastest one) instead of the latest.
 */
const offsets: number[] = [];
function offsetFrom(nowMs: number): number {
  offsets.push(nowMs - Date.now());
  if (offsets.length > 12) offsets.shift();
  return Math.max(...offsets);
}

async function loadLive(): Promise<LiveResponse & { offsetMs: number }> {
  const res = await fetch("/api/live", { cache: "no-store" });
  if (!res.ok) throw new Error(`live: ${res.status}`);
  const body = (await res.json()) as LiveResponse;
  return { ...body, offsetMs: offsetFrom(body.nowMs) };
}

/**
 * The live auction: read every `intervalMs` while a lot is open, so a bid shows
 * as soon as it lands, and once a second the rest of the time.
 */
export function useLive(intervalMs = 250) {
  return useQuery({
    queryKey: ["live"],
    queryFn: loadLive,
    refetchInterval: (q) => (q.state.data?.state.lot?.phase === "open" ? intervalMs : Math.max(intervalMs, 1000)),
    refetchIntervalInBackground: false,
    retry: 1,
  });
}

/** A clock that ticks every `ms`, in server time. Null until mounted. */
export function useServerClock(offsetMs: number | undefined, ms = 200): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now() + (offsetMs ?? 0));
    tick();
    const t = setInterval(tick, ms);
    return () => clearInterval(t);
  }, [offsetMs, ms]);
  return now;
}

export const laptopConnected = (seenMs: number | undefined, now: number | null) =>
  !!seenMs && now !== null && now - seenMs < LAPTOP_TIMEOUT_MS;

/** 75000 ms → "1:15" */
export function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
