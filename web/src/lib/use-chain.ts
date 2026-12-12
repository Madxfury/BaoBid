"use client";

import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { readSnapshot, snapshotFromJson, type Snapshot } from "./chain";

/*
 * Read Sepolia from the browser first. If no public RPC answers within 10 s
 * (some phone browsers and networks block them), ask the site's server to read
 * it instead, and keep doing so for the rest of the visit.
 */
let viaServer = false;

async function fromServer(): Promise<Snapshot> {
  const res = await fetch("/api/snapshot", { cache: "no-store" });
  if (!res.ok) throw new Error(`snapshot ${res.status}`);
  return snapshotFromJson(await res.text());
}

async function loadSnapshot(): Promise<Snapshot> {
  if (viaServer) return fromServer();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Sepolia RPC timed out")), 10_000);
  });
  try {
    return await Promise.race([readSnapshot(), deadline]);
  } catch {
    viaServer = true;
    return fromServer();
  } finally {
    clearTimeout(timer);
  }
}

/** The contract's whole history, refreshed every 20 s while the page is open. */
export function useSnapshot() {
  return useQuery({ queryKey: ["snapshot"], queryFn: loadSnapshot, refetchInterval: 20_000, staleTime: 15_000, retry: 2 });
}

/*
 * A shared one-second clock. Null during prerender and hydration,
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
