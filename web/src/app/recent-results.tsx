"use client";

import Link from "next/link";
import { LotStatusPill } from "@/components/lot-status";
import { LotTag, Panel, Skeleton, SourceBadge } from "@/components/ui";
import { finalAmount } from "@/lib/chain";
import { formatEth, fromNow } from "@/lib/format";
import { useNow, useSnapshot } from "@/lib/use-chain";

export function RecentResults() {
  const snapshot = useSnapshot();
  const now = useNow();
  const lots = snapshot.data?.lots.slice(0, 5) ?? [];

  return (
    <Panel className="p-6">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xl font-bold">Latest hammers</h3>
        <SourceBadge source={snapshot.isError ? "error" : snapshot.data ? "chain" : "loading"} />
      </div>
      <ul className="mt-5 divide-y divide-line">
        {snapshot.isPending
          ? Array.from({ length: 4 }, (_, i) => (
              <li key={i} className="py-3">
                <Skeleton className="h-6 w-full" />
              </li>
            ))
          : lots.map((lot) => (
              <li key={String(lot.id)}>
                <Link href={`/lots/${lot.id}`} className="flex items-center gap-3 py-3 hover:text-ink">
                  <LotTag lot={lot.id} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{lot.title || `Lot ${lot.id}`}</span>
                    <span className="block text-xs text-ink-3">{now === null ? "" : fromNow(lot.closed.atMs, now)}</span>
                  </span>
                  <span className="font-narrow tabular text-lg font-extrabold">{formatEth(finalAmount(lot))} ETH</span>
                  <span className="hidden sm:inline">
                    <LotStatusPill lot={lot} nowMs={now} />
                  </span>
                </Link>
              </li>
            ))}
      </ul>
      <Link href="/lots" className="mt-4 inline-block text-sm font-semibold text-cobalt hover:underline">
        All lots
      </Link>
    </Panel>
  );
}
