"use client";

import { LotCard } from "@/components/lot-card";
import { PageHeader, Panel, Skeleton, SourceBadge } from "@/components/ui";
import { finalAmount, lotStatus } from "@/lib/chain";
import { formatEth } from "@/lib/format";
import { useNow, useSnapshot } from "@/lib/use-chain";

export function LotsView() {
  const snapshot = useSnapshot();
  const now = useNow();
  const lots = snapshot.data?.lots ?? [];
  const paid = lots.filter((l) => l.paid);
  const total = paid.reduce((sum, l) => sum + finalAmount(l), 0n);
  const runnerUps = lots.filter((l) => l.offered).length;

  return (
    <>
      <PageHeader
        title="Every lot, from the chain"
        lede="Each lot below was closed on Sepolia with a bid signed inside a TAG. Open one to see its hammer, any runner-up offer and the payment."
        aside={<SourceBadge source={snapshot.isError ? "error" : snapshot.data ? "chain" : "loading"} />}
      />

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Lots closed", snapshot.data ? String(lots.length) : null],
          ["Paid from a TAG", snapshot.data ? String(paid.length) : null],
          ["ETH paid to the seller", snapshot.data ? formatEth(total) : null],
          ["Passed to a runner-up", snapshot.data ? String(runnerUps) : null],
        ].map(([label, value]) => (
          <Panel key={label} className="p-4">
            <dt className="text-xs font-medium text-ink-3">{label}</dt>
            <dd className="font-narrow tabular mt-1 text-3xl font-extrabold">{value ?? <Skeleton className="h-8 w-16" />}</dd>
          </Panel>
        ))}
      </dl>

      {snapshot.isError ? (
        <Panel className="mt-8 p-6 text-ink-2">The Sepolia RPC did not answer. The page will try again by itself.</Panel>
      ) : null}

      <ul className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {snapshot.isPending
          ? Array.from({ length: 6 }, (_, i) => (
              <li key={i}>
                <Skeleton className="h-80 w-full rounded-panel" />
              </li>
            ))
          : lots.map((lot) => (
              <li key={String(lot.id)} data-status={now === null ? undefined : lotStatus(lot, now)}>
                <LotCard lot={lot} nowMs={now} />
              </li>
            ))}
      </ul>
    </>
  );
}
