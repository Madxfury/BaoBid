import Link from "next/link";
import { addressUrl, config } from "@/lib/config";
import { shortAddress } from "@/lib/format";
import { PaddleMark } from "./brand";

export function SiteFooter() {
  return (
    <footer className="mt-24 border-t border-line">
      <div className="mx-auto grid w-full max-w-[76rem] gap-8 px-4 py-10 text-sm text-ink-2 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr] lg:px-8">
        <div className="flex items-start gap-3">
          <PaddleMark className="size-9 shrink-0" />
          <div className="max-w-sm">
            <p>
              BaoBid runs live auctions from hardware-wallet paddles. Every hammer and every payment is a Sepolia transaction, and
              this site reads them straight from the chain.
            </p>
            <p className="mt-3 text-xs text-ink-3">
              Design adapted from{" "}
              <a className="underline hover:text-ink" href="https://bid3.vercel.app" target="_blank" rel="noreferrer">
                Bid3
              </a>{" "}
              (MIT, © 2026 ItzKev!).
            </p>
          </div>
        </div>
        <ul className="flex flex-col gap-2">
          <li>
            <Link className="hover:text-ink" href="/lots">
              Every lot
            </Link>
          </li>
          <li>
            <Link className="hover:text-ink" href="/tags">
              The TAG wallets
            </Link>
          </li>
          <li>
            <Link className="hover:text-ink" href="/contract">
              Check the contract
            </Link>
          </li>
          <li>
            <a className="hover:text-ink" href={config.repo} target="_blank" rel="noreferrer">
              Source on GitHub
            </a>
          </li>
        </ul>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
          <dt className="text-ink-3">Network</dt>
          <dd>
            {config.chainName}, chain {config.chainId}
          </dd>
          <dt className="text-ink-3">Contract</dt>
          <dd>
            <a className="tabular hover:text-ink" href={addressUrl(config.contract)} target="_blank" rel="noreferrer">
              {shortAddress(config.contract)}
            </a>
          </dd>
          <dt className="text-ink-3">Data</dt>
          <dd>Read by your browser from Sepolia</dd>
        </dl>
      </div>
    </footer>
  );
}
