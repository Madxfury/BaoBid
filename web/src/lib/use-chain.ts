"use client";

import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { readSnapshot } from "./chain";

/** The contract's whole history, refreshed every 20 s while the page is open. */
export function useSnapshot() {
  return useQuery({ queryKey: ["snapshot"], queryFn: readSnapshot, refetchInterval: 20_000, staleTime: 15_000 });
}

/*
 * A shared one-second clock (as in Bid3). Null during prerender and hydration,
 * so no time-dependent text is baked into the static HTML.
 */
let now: number | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      for (const l of listeners) l();
    }, 1_000);
    queueMicrotask(() => listeners.forEach((l) => l()));
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

export function useNow(): number | null {
  return useSyncExternalStore(subscribe, () => now, () => null);
}
