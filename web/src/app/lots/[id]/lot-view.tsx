"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { LotStatusPill } from "@/components/lot-status";
import {
  buttonClass,
  LotTag,
  PageHeader,
  Panel,
  Skeleton,
  SourceBadge,
} from "@/components/ui";
import { Digest } from "@/components/digest";
import {
  finalAmount,
  lotStatus,
  payCalldataDigest,
  type ChainEvent,
} from "@/lib/chain";
import { addressUrl, txUrl } from "@/lib/config";
import {
  duration,
  formatEth,
  formatUnits,
  shortAddress,
  shortDateTime,
} from "@/lib/format";
import { useNow, useSnapshot } from "@/lib/use-chain";

function Step({
  done,
  tone,
  title,
  children,
  event,
}: {
  done: boolean;
  tone: "live" | "paddle" | "cobalt" | "halt";
  title: string;
  children: ReactNode;
  event?: ChainEvent;
}) {
  const dot = {
    live: "bg-live",
    paddle: "bg-paddle",
    cobalt: "bg-cobalt",
    halt: "bg-halt",
  }[tone];
  return (
    <li className="group relative pb-8 pl-8 last:pb-0">
      <span
        className="absolute left-[7px] top-5 bottom-0 w-px bg-line group-last:hidden"
        aria-hidden
      />
      <span
        className={`absolute left-0 top-1.5 size-[15px] rounded-full border-2 border-surface ${done ? dot : "bg-line-strong"} ${done ? "" : "animate-pulse-dot"}`}
        aria-hidden
      />
      <h3 className="text-lg font-bold">{title}</h3>
      <div className="mt-1 text-ink-2">{children}</div>
      {event ? (
        <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-3">
          <span className="tabular">{shortDateTime(event.atMs)}</span>
          <a
            className="font-semibold text-cobalt hover:underline"
            href={txUrl(event.tx)}
            target="_blank"
            rel="noreferrer"
          >
            Transaction {shortAddress(event.tx, 8, 6)}
          </a>
        </p>
      ) : null}
    </li>
  );
}

function Wallet({ address }: { address: string }) {
  return (
    <a
      className="tabular font-semibold text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink"
      href={addressUrl(address)}
      target="_blank"
      rel="noreferrer"
    >
      {shortAddress(address)}
    </a>
  );
}

export function LotView({ id }: { id: string }) {
  const snapshot = useSnapshot();
  const now = useNow();
  const lot = snapshot.data?.lots.find((l) => String(l.id) === id);

  if (snapshot.isPending)
    return <Skeleton className="mt-14 h-96 w-full rounded-panel" />;
  if (!lot) {
    return (
      <div className="py-16">
        <PageHeader
          title={`No lot ${id} on chain`}
          lede="The contract has no record of this lot. It may never have been sold."
        />
        <Link href="/lots" className={buttonClass("primary")}>
          See every lot
        </Link>
      </div>
    );
  }

  const status = lotStatus(lot, now ?? lot.closed.atMs);
  const amount = finalAmount(lot);
  const owedBy = lot.offered ?? lot.closed;
  const startedAt = lot.offered?.atMs ?? lot.closed.atMs;

  return (
    <>
      <PageHeader
        title={lot.title || `Lot ${lot.id}`}
        lede={
          <span className="flex flex-wrap items-center gap-3">
            <LotTag lot={lot.id} size="sm" />
            <LotStatusPill lot={lot} nowMs={now} />
          </span>
        }
        aside={<SourceBadge source={snapshot.isError ? "error" : "chain"} />}
      />

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Panel className="p-6 sm:p-8">
          <ol>
            <Step
              done
              tone="live"
              title={`Hammer: TAG ${lot.closed.tag} won`}
              event={lot.closed}
            >
              TAG {lot.closed.tag} bid{" "}
              <strong className="text-ink">
                {formatUnits(lot.closed.amountWei)}
              </strong>{" "}
              ({formatEth(lot.closed.amountWei)} ETH). The contract recovered
              the bid&apos;s signature to TAG {lot.closed.tag}&apos;s wallet{" "}
              <Wallet address={lot.closed.wallet} /> before recording it.
            </Step>
            {lot.offered ? (
              <Step
                done
                tone="cobalt"
                title={`Passed to the runner-up, TAG ${lot.offered.tag}`}
                event={lot.offered}
              >
                TAG {lot.closed.tag} did not pay within the pay window, so the
                lot went to TAG {lot.offered.tag} at its own signed bid of{" "}
                <strong className="text-ink">
                  {formatUnits(lot.offered.amountWei)}
                </strong>{" "}
                ({formatEth(lot.offered.amountWei)} ETH). TAG {lot.closed.tag}{" "}
                can no longer pay for it.
              </Step>
            ) : null}
            {lot.paid ? (
              <Step
                done
                tone="live"
                title={`Paid by TAG ${lot.paid.tag}`}
                event={lot.paid}
              >
                One press on TAG {lot.paid.tag} signed the payment of{" "}
                <strong className="text-ink">
                  {formatEth(lot.paid.amountWei)} ETH
                </strong>{" "}
                from its own wallet, {duration(lot.paid.atMs - startedAt)} after
                it was asked. The contract sent it straight to the seller{" "}
                <Wallet address={lot.paid.seller} />.
              </Step>
            ) : status === "unpaid" ? (
              <Step done tone="halt" title="Not paid">
                TAG {owedBy.tag} did not pay by the deadline (
                {shortDateTime(lot.payByMs)}).
                {lot.offered
                  ? " The runner-up offer is used up."
                  : " The auctioneer can offer the lot to the runner-up."}
              </Step>
            ) : (
              <Step
                done={false}
                tone="paddle"
                title={`Waiting for TAG ${owedBy.tag} to pay`}
              >
                TAG {owedBy.tag}&apos;s screen says &ldquo;Press BID to
                PAY&rdquo;.{" "}
                {now === null ? null : (
                  <>
                    Time left:{" "}
                    <strong className="tabular text-ink">
                      {duration(lot.payByMs - now)}
                    </strong>
                    .
                  </>
                )}
                <span className="mt-2 block">
                  Above the press bar, the TAG shows a check code for the
                  payment it is about to sign. It should match this one:
                </span>
                <Digest
                  label="Calldata Digest"
                  hex={payCalldataDigest(lot.id)}
                />
              </Step>
            )}
          </ol>
        </Panel>

        <div className="flex flex-col gap-6">
          <Panel className="p-6">
            <p className="text-xs font-medium text-ink-3">
              {lot.paid ? "Sold for" : "Owed"}
            </p>
            <p className="font-narrow tabular text-[clamp(3rem,7vw,4.5rem)] font-extrabold leading-none">
              {formatEth(amount)}{" "}
              <span className="text-xl font-semibold text-ink-3">ETH</span>
            </p>
            <p className="tabular mt-2 text-sm text-ink-3">
              {formatUnits(amount)} on the TAG screen · 1 unit = 0.000001 ETH
            </p>
          </Panel>
          <Panel className="p-6">
            <h3 className="font-bold">On the record</h3>
            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-ink-3">Lot id</dt>
              <dd className="tabular">{String(lot.id)}</dd>
              <dt className="text-ink-3">Winning bid</dt>
              <dd className="tabular">{lot.closed.amountWei.toString()} wei</dd>
              {lot.offered ? (
                <>
                  <dt className="text-ink-3">Runner-up bid</dt>
                  <dd className="tabular">
                    {lot.offered.amountWei.toString()} wei
                  </dd>
                </>
              ) : null}
              <dt className="text-ink-3">Must pay</dt>
              <dd>
                TAG {owedBy.tag}, <Wallet address={owedBy.wallet} />
              </dd>
              <dt className="text-ink-3">Pay by</dt>
              <dd className="tabular">{shortDateTime(lot.payByMs)}</dd>
            </dl>
          </Panel>
        </div>
      </div>
    </>
  );
}
