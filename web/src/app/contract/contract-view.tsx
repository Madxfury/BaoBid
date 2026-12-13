"use client";

import { buttonClass, CheckMark, PageHeader, Panel, Skeleton, SourceBadge } from "@/components/ui";
import { addressUrl, config, txUrl } from "@/lib/config";
import { shortAddress } from "@/lib/format";
import { useSnapshot } from "@/lib/use-chain";

const FUNCTIONS = [
  ["registerTag(tag, wallet)", "operator", "Records TAG 1 and TAG 2's wallet addresses. Only these wallets can win."],
  ["closeLot(lotId, amountWei, sig, title)", "operator", "The hammer. Recovers the winning bid's EIP-712 signature; the signer must be a registered TAG."],
  ["pay(lotId)", "the winning TAG", "Exactly the winning amount, from the winner's own wallet, forwarded to the seller in the same call."],
  ["offerToRunnerUp(lotId, amountWei, sig)", "operator", "After the pay window, once: the lot goes to the other TAG at its own signed bid."],
  ["setSeller, setPayWindow", "operator", "Settings. The pay window is 30 seconds to one day."],
];

const DOMAIN = `EIP712Domain {
  name:              "BaoBid"
  version:           "1"
  chainId:           11155111
  verifyingContract: ${config.contract}
}
Bid(uint256 lotId, uint256 amountWei)`;

export function ContractView() {
  const snapshot = useSnapshot();
  const data = snapshot.data;

  return (
    <>
      <PageHeader
        title="BaoBidAuction"
        lede="The contract that turns a TAG's signed bid into a sale, and only accepts payment from the TAG that won."
        aside={
          <>
            <SourceBadge source={snapshot.isError ? "error" : data ? "chain" : "loading"} />
            <a className={buttonClass("outline", "sm")} href={addressUrl(config.contract)} target="_blank" rel="noreferrer">
              Etherscan
            </a>
          </>
        }
      />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Panel className="p-6">
          <p className="text-xs font-medium text-ink-3">Address on Sepolia (chain {config.chainId})</p>
          <a className="tabular mt-1 block break-all text-lg font-bold text-cobalt hover:underline" href={addressUrl(config.contract)} target="_blank" rel="noreferrer">
            {config.contract}
          </a>
          <ul className="mt-5 flex flex-col gap-2.5 text-ink-2">
            <li className="flex items-start gap-2">
              <CheckMark ok className="mt-1" />
              <span>
                Source verified on{" "}
                <a className="font-semibold text-cobalt hover:underline" href={config.sourcify} target="_blank" rel="noreferrer">
                  Sourcify
                </a>{" "}
                with an exact match: creation and runtime bytecode.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckMark ok className="mt-1" />
              <span>
                Solidity 0.8.28, optimizer 200 runs, EVM cancun.{" "}
                <a className="font-semibold text-cobalt hover:underline" href={`${config.repo}/blob/main/contracts/BaoBidAuction.sol`} target="_blank" rel="noreferrer">
                  Read the source
                </a>
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckMark ok className="mt-1" />
              <span>
                Deployed in{" "}
                <a className="font-semibold text-cobalt hover:underline" href={txUrl(config.deployTx)} target="_blank" rel="noreferrer">
                  {shortAddress(config.deployTx, 8, 6)}
                </a>
                . The same address is built into the TAG firmware, so a TAG can never sign for another contract.
              </span>
            </li>
          </ul>
        </Panel>
        <Panel className="p-6">
          <h2 className="font-bold">Live settings</h2>
          {data ? (
            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-ink-3">Pay window</dt>
              <dd className="tabular">{data.payWindowSeconds} seconds</dd>
              <dt className="text-ink-3">Operator</dt>
              <dd>
                <a className="tabular text-cobalt hover:underline" href={addressUrl(data.operator)} target="_blank" rel="noreferrer">
                  {shortAddress(data.operator)}
                </a>{" "}
                <span className="text-ink-3">(the auctioneer&apos;s laptop)</span>
              </dd>
              <dt className="text-ink-3">Seller</dt>
              <dd>
                <a className="tabular text-cobalt hover:underline" href={addressUrl(data.seller)} target="_blank" rel="noreferrer">
                  {shortAddress(data.seller)}
                </a>
              </dd>
              {data.tags.map((t) => (
                <div key={t.tag} className="contents">
                  <dt className="text-ink-3">TAG {t.tag}</dt>
                  <dd>
                    <a className="tabular text-cobalt hover:underline" href={addressUrl(t.wallet)} target="_blank" rel="noreferrer">
                      {shortAddress(t.wallet)}
                    </a>
                  </dd>
                </div>
              ))}
              <dt className="text-ink-3">Read at block</dt>
              <dd className="tabular">{data.latestBlock.toLocaleString("en-US")}</dd>
            </dl>
          ) : (
            <Skeleton className="mt-4 h-40 w-full" />
          )}
        </Panel>
      </div>

      <Panel className="mt-6 overflow-hidden">
        <h2 className="px-6 pt-6 text-xl font-bold">Functions</h2>
        <div className="overflow-x-auto">
          <table className="mt-4 w-full min-w-[40rem] text-left text-sm">
            <thead className="border-y border-line bg-surface-2 text-ink-3">
              <tr>
                <th className="px-6 py-2.5 font-medium">Function</th>
                <th className="px-6 py-2.5 font-medium">Who may call it</th>
                <th className="px-6 py-2.5 font-medium">What it does</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {FUNCTIONS.map(([fn, who, what]) => (
                <tr key={fn}>
                  <td className="tabular px-6 py-3 font-semibold">{fn}</td>
                  <td className="px-6 py-3 text-ink-2">{who}</td>
                  <td className="px-6 py-3 text-ink-2">{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
        <Panel className="p-6">
          <h2 className="text-xl font-bold">What a TAG signs</h2>
          <p className="mt-2 text-ink-2">
            Every bid is EIP-712 typed data. The amount is in wei: a bid of 1500 on the TAG screen is 1500 × 10¹² wei = 0.0015 ETH.
            The TAG normalises s to the low half (EIP-2), and the contract refuses a high-s copy.
          </p>
          <pre className="tabular mt-4 overflow-x-auto rounded-lg bg-surface-2 p-4 text-[0.8125rem] leading-relaxed text-ink">{DOMAIN}</pre>
        </Panel>
        <Panel className="p-6">
          <h2 className="text-xl font-bold">If an attacker controls…</h2>
          <dl className="mt-4 divide-y divide-line text-sm">
            {[
              ["the gateway", "they can show a wrong price or drop bids, but cannot make a TAG sign more than its screen showed, or pay anyone but this contract."],
              ["the laptop", "they can refuse to settle, but cannot forge a TAG's bid or payment: it holds no TAG key."],
              ["one TAG", "they can change that TAG, but cannot touch the other TAG's money; the contract still takes only exact, signed amounts."],
            ].map(([who, what]) => (
              <div key={who} className="grid gap-1 py-3 sm:grid-cols-[7rem_1fr] sm:gap-4">
                <dt className="font-bold">{who}</dt>
                <dd className="text-ink-2">{what}</dd>
              </div>
            ))}
          </dl>
        </Panel>
      </div>
    </>
  );
}
