import type { ReactNode } from "react";
import { ButtonLink } from "@/components/ui";

/*
 * "Why not a paddle, an app or a phone wallet?": the BaoBid TAG against the
 * other ways a bidder can say "mine". Every TAG claim is something the
 * firmware or the contract does (tag/dabao, contracts/BaoBidAuction.sol);
 * the timings are from TAG 1 on firmware 13 (docs/bench/fw13-*-tag1.txt).
 */

type Mark = "yes" | "partly" | "no";

const RIVALS = [
  { name: "Paddle", key: "No key", note: "A numbered paddle and a raised hand" },
  { name: "Bidding app", key: "Their server", note: "Your account and password" },
  { name: "Phone wallet", key: "Your phone", note: "An app beside all your others" },
  { name: "Hardware wallet", key: "A separate device", note: "Its own chip, one approval at a time" },
] as const;

const ROWS: { label: string; icon: ReactNode; tag: string; rivals: [Mark, string][] }[] = [
  {
    label: "Who can fake your bid",
    icon: <ShieldIcon />,
    tag: "Only the chip: the contract checks its signature",
    rivals: [
      ["no", "Whoever writes it down"],
      ["no", "Whoever runs the server"],
      ["yes", "No one, once you sign"],
      ["yes", "No one, once you sign"],
    ],
  },
  {
    label: "What one bid takes",
    icon: <BoltIcon />,
    tag: "One press, signed on the chip in 7 ms",
    rivals: [
      ["yes", "A raised hand"],
      ["yes", "A tap"],
      ["partly", "Unlock, open, approve"],
      ["no", "Connect, review, confirm"],
    ],
  },
  {
    label: "What you approve",
    icon: <EyeIcon />,
    tag: "The lot and price on the TAG's own screen",
    rivals: [
      ["partly", "What the auctioneer calls"],
      ["partly", "What the app shows you"],
      ["partly", "A pop-up on your phone"],
      ["yes", "The amount on its own screen"],
    ],
  },
  {
    label: "Who knows it's you",
    icon: <MaskIcon />,
    tag: "No one: the room sees a TAG number",
    rivals: [
      ["no", "The whole room"],
      ["no", "The platform, by name"],
      ["partly", "Anyone who links your wallet"],
      ["partly", "Anyone who links your wallet"],
    ],
  },
  {
    label: "Most it will spend",
    icon: <LockIcon />,
    tag: "0.05 ETH a bid, and only to the auction contract",
    rivals: [
      ["partly", "Settled later, by hand"],
      ["no", "Your card on file"],
      ["partly", "Any amount you approve"],
      ["partly", "Any amount you approve"],
    ],
  },
  {
    label: "Where the money goes",
    icon: <ArrowIcon />,
    tag: "Straight to the seller, from the TAG's own wallet",
    rivals: [
      ["no", "The house collects, then pays out"],
      ["no", "The platform collects"],
      ["yes", "From your wallet"],
      ["yes", "From your wallet"],
    ],
  },
];

const MARK_TEXT: Record<Mark, string> = { yes: "Yes", partly: "Partly", no: "No" };

export function DabaoCompare() {
  return (
    <section id="compare" aria-labelledby="compare-title" className="scroll-mt-24">
      <div className="mx-auto max-w-3xl text-center">
        <p className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-ink-2">
          <ChipIcon className="size-5 text-paddle" />
          Compare
        </p>
        <h2 id="compare-title" className="mt-4 text-balance text-4xl font-bold tracking-tight sm:text-5xl">
          Why not just raise a paddle, or bid from a phone?
        </h2>
        <p className="mx-auto mt-5 max-w-2xl text-pretty text-lg text-ink-2">
          A TAG bids as fast as a paddle, signs like a hardware wallet, and the room never learns who is holding it. The
          Dabao&apos;s Baochip-1x is what makes all three true at once.
        </p>
      </div>

      <Legend className="mt-10 justify-center xl:hidden" />
      <CompareCards className="mt-6 xl:hidden" />
      <CompareTable className="mt-14 hidden xl:block" />

      <p className="mx-auto mt-6 max-w-4xl text-center text-sm text-ink-3">
        Chip facts: the{" "}
        <a className="underline decoration-line-strong underline-offset-2 hover:text-ink" href="https://baochip.github.io/baochip-1x/" target="_blank" rel="noreferrer">
          Baochip-1x book
        </a>{" "}
        and the{" "}
        <a className="underline decoration-line-strong underline-offset-2 hover:text-ink" href="https://www.crowdsupply.com/baochip/dabao" target="_blank" rel="noreferrer">
          Dabao on Crowd Supply
        </a>{" "}
        ($9.50 a board), checked 15 Dec 2026. TAG timings measured on TAG 1, firmware 13.
      </p>
    </section>
  );
}

/* ------------------------------------------------------------------ desktop */

function CompareTable({ className = "" }: { className?: string }) {
  return (
    <div className={`rounded-stage bg-surface-2 p-3 ring-1 ring-line ${className}`}>
      <div
        role="table"
        aria-label="The BaoBid TAG compared with a paddle, a bidding app, a phone wallet and a hardware wallet"
        className="relative grid grid-cols-[12.5rem_minmax(15.5rem,1.4fr)_repeat(4,minmax(0,1fr))] grid-rows-[repeat(8,auto)] rounded-[1.1rem] bg-surface shadow-lift"
      >
        {/* The TAG's column: a raised card behind its cells, with its badge on the top edge. */}
        <div
          aria-hidden
          className="pointer-events-none relative col-start-2 row-start-1 row-end-[-1] -mt-6 -mb-3 rounded-[1.35rem] border-2 border-paddle bg-paddle-soft/45 shadow-lift"
        >
          <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-paddle px-4 py-1 text-xs font-bold uppercase tracking-[0.14em] text-paddle-ink shadow-lift">
            The chip does it
          </span>
        </div>

        <div role="row" className="contents">
          <div role="columnheader" className="col-start-1 row-start-1 flex items-end px-6 pb-7 pt-8">
            <span className="sr-only">Question</span>
            <Legend />
          </div>
          <div role="columnheader" className="relative col-start-2 row-start-1 px-7 pb-7 pt-5">
            <p className="flex items-center gap-2.5 text-lg font-bold text-ink">
              <ChipIcon className="size-7 text-paddle" />
              BaoBid TAG
            </p>
            <p className="mt-4 text-[2.15rem] font-bold leading-none tracking-tight text-ink">In the chip</p>
            <p className="mt-2 text-sm text-ink-2">Baochip-1x on a $9.50 Dabao</p>
          </div>
          {RIVALS.map((r, i) => (
            <div key={r.name} role="columnheader" className="row-start-1 px-5 pb-7 pt-8" style={{ gridColumnStart: i + 3 }}>
              <p className="font-semibold text-ink-2">{r.name}</p>
              <p className="mt-3 text-2xl font-bold leading-tight tracking-tight text-ink">{r.key}</p>
              <p className="mt-1.5 text-sm text-ink-3">{r.note}</p>
            </div>
          ))}
        </div>

        {ROWS.map((row, ri) => (
          <div key={row.label} role="row" className="contents">
            <div role="rowheader" className="col-start-1 flex items-center gap-3.5 border-t border-line px-6 py-6" style={{ gridRowStart: ri + 2 }}>
              <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-surface text-ink shadow-[0_1px_2px_rgba(23,27,51,0.06)]">
                {row.icon}
              </span>
              <span className="font-semibold leading-snug text-ink">{row.label}</span>
            </div>
            <div role="cell" className="relative col-start-2 flex px-7" style={{ gridRowStart: ri + 2 }}>
              <div className="flex w-full items-center gap-3 border-t border-paddle/35 py-6">
                <TagCheck />
                <span className="font-semibold leading-snug text-ink">{row.tag}</span>
              </div>
            </div>
            {row.rivals.map(([mark, text], ci) => (
              <div
                key={ci}
                role="cell"
                className="flex items-center gap-3 border-t border-line px-5 py-6"
                style={{ gridRowStart: ri + 2, gridColumnStart: ci + 3 }}
              >
                <MarkIcon mark={mark} />
                <span className="leading-snug text-ink-2">{text}</span>
              </div>
            ))}
          </div>
        ))}

        <div role="row" className="contents">
          <div role="cell" className="col-start-1 row-start-8 border-t border-line" />
          <div role="cell" className="relative col-start-2 row-start-8 px-6 pb-7 pt-6">
            <ButtonLink href="/live" variant="primary" size="lg" className="w-full">
              Watch a lot live
            </ButtonLink>
          </div>
          <div role="cell" className="col-span-4 col-start-3 row-start-8 flex items-center border-t border-line px-6 py-6">
            <p className="max-w-3xl text-ink-2">
              The TRNG makes the key, RRAM keeps it behind the MMU vault, the PKE signs and a BIO core double-checks every
              press. The XIAO and the gateway only carry messages.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------- mobile */

function CompareCards({ className = "" }: { className?: string }) {
  return (
    <div className={`grid gap-4 lg:grid-cols-2 ${className}`}>
      {ROWS.map((row) => (
        <article key={row.label} className="rounded-panel border border-line bg-surface p-4 shadow-lift sm:p-5">
          <h3 className="flex items-center gap-3 font-semibold text-ink">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-surface text-ink">{row.icon}</span>
            {row.label}
          </h3>
          <div className="mt-4 rounded-xl border-2 border-paddle bg-paddle-soft/45 p-3.5">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-ink-2">BaoBid TAG</p>
            <p className="mt-1.5 flex items-start gap-2.5 font-semibold text-ink">
              <TagCheck className="mt-0.5" />
              {row.tag}
            </p>
          </div>
          <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-3 px-1 sm:grid-cols-2">
            {row.rivals.map(([mark, text], i) => (
              <div key={RIVALS[i].name} className="flex items-start gap-2.5">
                <MarkIcon mark={mark} className="mt-0.5" />
                <div className="min-w-0">
                  <dt className="text-xs font-semibold uppercase tracking-[0.1em] text-ink-3">{RIVALS[i].name}</dt>
                  <dd className="text-sm text-ink-2">{text}</dd>
                </div>
              </div>
            ))}
          </dl>
        </article>
      ))}
      <div className="rounded-panel border border-line bg-surface p-4 sm:p-5 lg:col-span-2">
        <p className="text-ink-2">
          The TRNG makes the key, RRAM keeps it behind the MMU vault, the PKE signs and a BIO core double-checks every press.
          The XIAO and the gateway only carry messages.
        </p>
        <ButtonLink href="/live" variant="primary" size="lg" className="mt-4 w-full">
          Watch a lot live
        </ButtonLink>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------- marks */

function Legend({ className = "" }: { className?: string }) {
  return (
    <ul className={`flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink-2 ${className}`}>
      {(["yes", "partly", "no"] as const).map((m) => (
        <li key={m} className="flex items-center gap-1.5">
          <MarkIcon mark={m} small />
          {MARK_TEXT[m]}
        </li>
      ))}
    </ul>
  );
}

function MarkIcon({ mark, small = false, className = "" }: { mark: Mark; small?: boolean; className?: string }) {
  const tone =
    mark === "yes" ? "bg-live-soft text-live" : mark === "partly" ? "bg-paddle-soft text-[color-mix(in_oklab,var(--paddle)_45%,var(--ink))]" : "bg-halt-soft text-halt";
  return (
    <span className={`grid shrink-0 place-items-center rounded-full ${small ? "size-6" : "size-7"} ${tone} ${className}`}>
      <span className="sr-only">{MARK_TEXT[mark]}: </span>
      <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {mark === "yes" ? <path d="m3.5 8.5 3 3 6-7" /> : mark === "partly" ? <path d="M4 9c1.3-1.6 2.7-1.6 4 0s2.7 1.6 4 0" /> : <path d="m4.5 4.5 7 7m0-7-7 7" />}
      </svg>
    </span>
  );
}

function TagCheck({ className = "" }: { className?: string }) {
  return (
    <span className={`grid size-7 shrink-0 place-items-center rounded-lg bg-paddle text-paddle-ink shadow-[inset_0_-2px_0_rgba(0,0,0,0.12)] ${className}`}>
      <span className="sr-only">Yes: </span>
      <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="m3.5 8.5 3 3 6-7" />
      </svg>
    </span>
  );
}

/* -------------------------------------------------------------------- icons */

function Icon({ children, className = "size-5" }: { children: ReactNode; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}

function ChipIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <rect x="9.5" y="9.5" width="5" height="5" rx="1" />
      <path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" />
    </Icon>
  );
}
function ShieldIcon() {
  return (
    <Icon>
      <path d="M12 3 5 6v5c0 4.4 3 8.3 7 9.5 4-1.2 7-5.1 7-9.5V6l-7-3Z" />
      <path d="m9 12 2 2 4-4" />
    </Icon>
  );
}
function BoltIcon() {
  return (
    <Icon>
      <path d="M13 3 5 13.5h6L10 21l8-10.5h-6L13 3Z" />
    </Icon>
  );
}
function EyeIcon() {
  return (
    <Icon>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.8" />
    </Icon>
  );
}
function MaskIcon() {
  return (
    <Icon>
      <path d="M3 8.5c3-1.3 6-1.5 9-1.5s6 .2 9 1.5c0 4.5-2.2 8-5.5 8-1.7 0-2.6-1.6-3.5-1.6S10.2 16.5 8.5 16.5C5.2 16.5 3 13 3 8.5Z" />
      <path d="M7 11h2.5M14.5 11H17" />
    </Icon>
  );
}
function LockIcon() {
  return (
    <Icon>
      <rect x="5" y="10.5" width="14" height="10" rx="2" />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3M12 14.5v2.5" />
    </Icon>
  );
}
function ArrowIcon() {
  return (
    <Icon>
      <path d="M4 12h14M13 6.5l5.5 5.5-5.5 5.5" />
    </Icon>
  );
}
