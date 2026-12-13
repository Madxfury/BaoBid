"use client";

import Link from "next/link";
import { TagPhoto } from "@/components/tag-photo";
import { PageHeader, Panel, Skeleton, SourceBadge } from "@/components/ui";
import { addressUrl, txUrl } from "@/lib/config";
import { formatEth, shortAddress } from "@/lib/format";
import { useSnapshot } from "@/lib/use-chain";

const HARDWARE: Record<number, { xiao: string; dabao: string }> = {
  1: { xiao: "14:63:93:BE:F0:BC", dabao: "WG6D4M" },
  2: { xiao: "14:63:93:BE:F5:94", dabao: "SWWJXK" },
};

export function TagsView() {
  const snapshot = useSnapshot();
  const data = snapshot.data;

  return (
    <>
      <PageHeader
        title="The TAGs are the wallets"
        lede="Each TAG's Dabao made its own secp256k1 key from its random-number generator the first time it booted. The firmware never sends the key anywhere; these addresses come from it."
        aside={<SourceBadge source={snapshot.isError ? "error" : data ? "chain" : "loading"} />}
      />
      <div className="grid gap-6 md:grid-cols-2">
        {(data?.tags ?? [{ tag: 1 }, { tag: 2 }]).map((t) => {
          const tag = t.tag;
          const full = data?.tags.find((x) => x.tag === tag);
          const won = data?.lots.filter((l) => (l.offered ?? l.closed).tag === tag) ?? [];
          const paid = data?.lots.filter((l) => l.paid?.tag === tag) ?? [];
          const spent = paid.reduce((sum, l) => sum + (l.paid?.amountWei ?? 0n), 0n);
          return (
            <Panel key={tag} className="flex flex-col gap-6 p-6 sm:flex-row">
              <div className="flex shrink-0 justify-center">
                <TagPhoto n={tag} screen={`tag${tag}-bid`} className="h-80" sizes="160px" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-2xl font-bold">TAG {tag}</h2>
                  <Link className="text-sm font-semibold text-cobalt hover:underline" href={`/tags/${tag}`}>
                    Owner and claim
                  </Link>
                </div>
                {full ? (
                  <>
                    <p className="mt-3 text-xs font-medium text-ink-3">Wallet, made on the chip</p>
                    <a className="tabular mt-1 block break-all text-sm font-semibold text-cobalt hover:underline" href={addressUrl(full.wallet)} target="_blank" rel="noreferrer">
                      {full.wallet}
                    </a>
                    <p className="mt-4 text-xs font-medium text-ink-3">Balance</p>
                    <p className="font-narrow tabular text-4xl font-extrabold leading-tight">
                      {formatEth(full.balanceWei, 5)} <span className="text-base font-semibold text-ink-3">ETH</span>
                    </p>
                    <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                      <dt className="text-ink-3">Lots it had to pay</dt>
                      <dd className="tabular">{won.length}</dd>
                      <dt className="text-ink-3">Paid from this TAG</dt>
                      <dd className="tabular">
                        {paid.length} lots, {formatEth(spent)} ETH
                      </dd>
                      <dt className="text-ink-3">XIAO MAC</dt>
                      <dd className="tabular">{HARDWARE[tag]?.xiao ?? "-"}</dd>
                      <dt className="text-ink-3">Dabao serial</dt>
                      <dd className="tabular">{HARDWARE[tag]?.dabao ?? "-"}</dd>
                      <dt className="text-ink-3">Registered</dt>
                      <dd>
                        <a className="text-cobalt hover:underline" href={txUrl(full.registeredTx)} target="_blank" rel="noreferrer">
                          {shortAddress(full.registeredTx, 8, 6)}
                        </a>
                      </dd>
                    </dl>
                    {paid.length ? (
                      <p className="mt-4 text-sm text-ink-2">
                        Last payment:{" "}
                        <Link className="font-semibold text-cobalt hover:underline" href={`/lots/${paid[0].id}`}>
                          lot {String(paid[0].id)}
                        </Link>
                      </p>
                    ) : null}
                  </>
                ) : (
                  <Skeleton className="mt-4 h-40 w-full" />
                )}
              </div>
            </Panel>
          );
        })}
      </div>

      <Panel className="mt-8 p-6">
        <h2 className="text-xl font-bold">What a TAG will and won&apos;t sign</h2>
        <ul className="mt-4 grid gap-3 text-ink-2 sm:grid-cols-2">
          <li>A bid only after a physical press, for exactly the price + step on its own screen.</li>
          <li>No bid above 0.05 ETH, or above the limit its owner signed, whatever the gateway asks for.</li>
          <li>A payment only for the lot it won, at exactly the price it won.</li>
          <li>At most 400,000 gas, 200 gwei per gas and 0.004 ETH of gas in all.</li>
          <li>Money can only go to the BaoBidAuction contract, whose address is built into the firmware.</li>
          <li>Signing takes about 7 ms on the Dabao&apos;s hardware public-key engine.</li>
        </ul>
      </Panel>
    </>
  );
}
