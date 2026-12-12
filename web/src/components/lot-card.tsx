import Link from "next/link";
import { finalAmount, type LotRecord } from "@/lib/chain";
import { formatEth, formatUnits, fromNow } from "@/lib/format";
import { LotStatusPill } from "./lot-status";
import { buttonClass, LotTag } from "./ui";

/** One lot as the contract recorded it. */
export function LotCard({ lot, nowMs }: { lot: LotRecord; nowMs: number | null }) {
  const amount = finalAmount(lot);
  const buyer = lot.paid?.tag ?? lot.offered?.tag ?? lot.closed.tag;
  return (
    <article className="flex h-full flex-col rounded-panel border border-line bg-surface p-5 transition-colors hover:border-line-strong">
      <div className="flex items-center justify-between gap-3">
        <LotTag lot={lot.id} size="sm" />
        <LotStatusPill lot={lot} nowMs={nowMs} />
      </div>

      <h2 className="mt-4 text-lg font-bold leading-snug" style={{ fontStretch: "105%" }}>
        {lot.title || `Lot ${lot.id}`}
      </h2>
      <p className="mt-1 text-sm text-ink-2">
        {lot.offered ? `Won by TAG ${lot.closed.tag}, then passed to TAG ${lot.offered.tag}` : `Won by TAG ${lot.closed.tag}`}
      </p>

      <div className="mt-auto pt-6">
        <p className="text-xs font-medium text-ink-3">{lot.paid ? `Paid by TAG ${buyer}` : `Owed by TAG ${buyer}`}</p>
        <p className="font-narrow tabular text-3xl font-extrabold leading-tight">
          {formatEth(amount)} <span className="text-base font-semibold text-ink-3">ETH</span>
        </p>
        <div className="mt-3 flex items-start justify-between gap-3 text-sm text-ink-3">
          <span className="tabular">{formatUnits(amount)} on the TAG screen</span>
          <span className="shrink-0">{nowMs === null ? "" : `Hammer ${fromNow(lot.closed.atMs, nowMs)}`}</span>
        </div>
        <div className="mt-4">
          <Link href={`/lots/${lot.id}`} className={buttonClass("outline", "md", "w-full")}>
            See it on chain
          </Link>
        </div>
      </div>
    </article>
  );
}
