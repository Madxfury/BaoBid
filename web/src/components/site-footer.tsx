import Link from "next/link";
import { addressUrl, config } from "@/lib/config";
import { shortAddress } from "@/lib/format";
import { BrandMark } from "./brand";

/** Who built BaoBid. A link left empty is not shown. */
const AUTHOR = {
  name: "Sanskar Parab",
  linkedin: "https://www.linkedin.com/in/sanskarparab/",
  github: "https://github.com/Madxfury",
  portfolio: "https://www.sanskarparab.me/",
};

const AUTHOR_LINKS = [
  { label: "LinkedIn", href: AUTHOR.linkedin },
  { label: "GitHub", href: AUTHOR.github },
  { label: "Portfolio", href: AUTHOR.portfolio },
].filter((l) => l.href);

export function SiteFooter() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto grid w-full max-w-[76rem] gap-8 px-4 py-10 text-sm text-ink-2 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr] lg:px-8">
        <div className="flex items-start gap-3">
          <BrandMark className="size-9 shrink-0" />
          <div className="max-w-sm">
            <p>
              BaoBid runs anonymous live auctions from hardware-wallet TAGs. Every hammer and every payment is a Sepolia
              transaction, and this site reads them straight from the chain.
            </p>
            <p className="mt-3 text-xs text-ink-3">© 2026 {AUTHOR.name} · MIT License</p>
          </div>
        </div>
        <ul className="flex flex-col gap-0.5">
          <li>
            <Link className="inline-block py-1 hover:text-ink" href="/lots">
              Every lot
            </Link>
          </li>
          <li>
            <Link className="inline-block py-1 hover:text-ink" href="/tags">
              The TAG wallets
            </Link>
          </li>
          <li>
            <Link className="inline-block py-1 hover:text-ink" href="/contract">
              Check the contract
            </Link>
          </li>
          <li>
            <a className="inline-block py-1 hover:text-ink" href={config.repo} target="_blank" rel="noreferrer">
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
          <dd>Read live from Sepolia</dd>
        </dl>
      </div>
      <div className="border-t border-line">
        <div className="mx-auto flex w-full max-w-[76rem] flex-col gap-3 px-4 py-5 text-sm text-ink-2 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <p>
            Designed and built by <span className="font-semibold text-ink">{AUTHOR.name}</span> for the{" "}
            <span className="font-semibold text-paddle">Dabao Hackathon</span>
          </p>
          <ul className="flex flex-wrap gap-2">
            {AUTHOR_LINKS.map((l) => (
              <li key={l.label}>
                <a
                  className="inline-flex h-8 items-center rounded-full border border-line-strong bg-surface px-3.5 text-xs font-semibold text-ink-2 hover:border-paddle/60 hover:text-ink"
                  href={l.href}
                  target="_blank"
                  rel="noreferrer"
                >
                  {l.label} ↗
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </footer>
  );
}
