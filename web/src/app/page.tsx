import { DabaoSection } from "@/components/dabao-flow";
import { GatewayPhoto } from "@/components/gateway-photo";
import { TagPhoto } from "@/components/tag-photo";
import { AnimatedGrid } from "@/components/ui/animated-grid";
import { ButtonLink, Container } from "@/components/ui";
import { RecentResults } from "./recent-results";

const STEPS = [
  {
    title: "Press BID to raise",
    body: "The TAG's own screen shows the next price in units and in ETH. One press bids exactly that, signed by the key inside its Dabao chip. No press, no bid.",
    tag: 1,
    screen: "tag1-bid",
  },
  {
    title: "Win at the hammer",
    body: "The gateway takes bids in the order they arrive. When time is up, the winning signed bid goes to the contract on Sepolia, which checks the signature itself.",
    tag: 2,
    screen: "tag2-hammer",
  },
  {
    title: "Press once more to pay",
    body: "The winning TAG's screen says Press BID to PAY. One press signs the payment from its own wallet. Walk away, and once the pay window ends the runner-up is asked instead.",
    tag: 3,
    screen: "tag3-pay",
  },
];

const WITHOUT_DABAO = [
  ["The key", "a file on the auctioneer's laptop", "made by the chip, kept in its vault, never leaves"],
  ["A bid", "whatever the gateway says you bid", "only a press on the TAG, signed for that exact price"],
  ["What you sign", "a number on someone else's screen", "the lot and price on the TAG's own screen"],
  ["Paying", "the auctioneer collects and forwards", "the TAG pays the seller from its own wallet"],
];

const ON_CHAIN = [
  ["The bid", "EIP-712 signed on the TAG for exactly the amount its screen showed"],
  ["The hammer", "posted to the contract, which only accepts a signature from a registered TAG"],
  ["The payment", "sent from the winning TAG's own wallet, for the exact amount, straight to the seller"],
  ["The fallback", "an unpaid lot goes to the runner-up at its own signed bid, once"],
];

export default function Home() {
  // the page is pulled up under the header, so the grid runs to the top of the window
  return (
    <div className="relative isolate -mb-24 -mt-20 pb-24 pt-20">
      <AnimatedGrid color="var(--line)" accent="var(--cobalt)" opacity={0.5} fade={false} glow={false} className="-z-10" />
      <Container className="pt-8 sm:pt-12 lg:pt-14">
        <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-10 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:gap-16">
          <div className="min-w-0">
            <h1 className="text-[2.1rem] font-extrabold leading-[1.04] sm:text-[3.3rem] lg:text-[2.85rem] xl:text-[3.5rem]">
              <span className="block">Press to bid.</span>
              <span className="block">Press to pay.</span>
              <span className="block whitespace-nowrap bg-gradient-to-r from-paddle via-[#ffe08a] to-paddle bg-[length:200%_100%] bg-clip-text text-transparent animate-shine">
                Settled on-chain.
              </span>
            </h1>
            <p className="mt-6 max-w-lg text-lg text-ink-2 sm:text-xl">
              Each bidder holds a TAG: a pocket hardware wallet that signs every bid and pays the moment the hammer falls.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <ButtonLink href="/lots" size="lg">
                See the lots
              </ButtonLink>
              <ButtonLink href="/#how-it-works" variant="outline" size="lg">
                How it works
              </ButtonLink>
            </div>
          </div>
          <GatewayPhoto />
        </div>
      </Container>

      <Container className="mt-12 scroll-mt-24 sm:mt-14">
        <h2 id="how-it-works" className="max-w-2xl scroll-mt-24 text-3xl font-bold sm:text-4xl">
          How a lot works
        </h2>
        <ol className="mt-10 grid gap-6 md:grid-cols-3">
          {STEPS.map((step, i) => (
            <li key={step.title} className="flex flex-col rounded-panel border border-line bg-surface p-6">
              <div className="relative flex justify-center">
                <span className="font-narrow tabular absolute left-0 top-0 text-5xl font-extrabold leading-none text-ink-3">{i + 1}</span>
                <TagPhoto n={step.tag} screen={step.screen} className="h-80" sizes="160px" />
              </div>
              <h3 className="mt-4 text-xl font-bold">{step.title}</h3>
              <p className="mt-2 text-ink-2">{step.body}</p>
            </li>
          ))}
        </ol>
        <p className="mt-5 max-w-2xl text-sm text-ink-3">
          The TAG refuses to sign a bid above 0.05 ETH, a payment for anything but the price it won, or a transaction with too much
          gas. The contract address is built into its firmware, so its money can only go one place.
        </p>
      </Container>

      <Container className="mt-24 scroll-mt-24 sm:mt-32">
        <div id="dabao" className="max-w-3xl scroll-mt-24">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-paddle">Inside every TAG</p>
          <h2 className="mt-3 text-3xl font-bold sm:text-4xl">The Dabao is the wallet</h2>
          <p className="mt-4 text-lg text-ink-2">
            Every key, hash and signature in BaoBid is made on the Dabao&apos;s Baochip-1x. Everything else only carries its
            messages. Follow one bid through TAG 1, live:
          </p>
        </div>
        <div className="mt-10">
          <DabaoSection />
        </div>

        <div className="mt-14">
          <h3 className="text-2xl font-bold">Take the Dabao out, and BaoBid stops being BaoBid</h3>
          <div className="mt-6 overflow-hidden rounded-panel border border-line">
            <div className="hidden grid-cols-[10rem_1fr_1fr] bg-surface-2 text-xs font-semibold uppercase tracking-[0.14em] text-ink-3 md:grid">
              <span className="px-5 py-3" />
              <span className="px-5 py-3">Without the Dabao</span>
              <span className="px-5 py-3 text-paddle">With the Dabao</span>
            </div>
            <dl className="divide-y divide-line">
              {WITHOUT_DABAO.map(([what, without, withIt]) => (
                <div key={what} className="grid gap-1 bg-surface px-5 py-4 md:grid-cols-[10rem_1fr_1fr] md:gap-0 md:px-0 md:py-0">
                  <dt className="font-bold md:px-5 md:py-4">{what}</dt>
                  <dd className="text-ink-3 line-through decoration-halt/60 md:px-5 md:py-4">{without}</dd>
                  <dd className="text-ink md:border-l md:border-paddle/40 md:px-5 md:py-4">{withIt}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </Container>

      <Container className="mt-24 sm:mt-32">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-12 lg:grid-cols-2 lg:gap-16">
          <div>
            <h2 className="text-3xl font-bold sm:text-4xl">Enforced on chain</h2>
            <p className="mt-4 max-w-xl text-lg text-ink-2">
              The room runs fast on the gateway. Everything that moves money is decided by the contract on Sepolia, where anyone can
              check it.
            </p>
            <dl className="mt-8 divide-y divide-line border-y border-line">
              {ON_CHAIN.map(([term, detail]) => (
                <div key={term} className="grid gap-1 py-4 sm:grid-cols-[9rem_1fr] sm:gap-6">
                  <dt className="font-bold">{term}</dt>
                  <dd className="text-ink-2">{detail}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-5 text-sm text-ink-3">
              Kept off chain: the live countdown and every bid that was outbid. Never kept anywhere: who holds a TAG. The keys
              never leave the TAGs.
            </p>
          </div>
          <RecentResults />
        </div>
      </Container>

      <Container className="mt-24 sm:mt-32">
        <div className="flex flex-col items-start justify-between gap-6 rounded-stage bg-banner px-6 py-10 text-banner-ink sm:flex-row sm:items-center sm:px-10">
          <div>
            <h2 className="text-2xl font-bold sm:text-3xl">Don&apos;t trust us. Check the contract.</h2>
            <p className="mt-2 max-w-lg text-banner-ink/75">
              The source is verified, every lot links to its transactions, and the TAG wallets are public.
            </p>
          </div>
          <ButtonLink href="/contract" variant="paddle" size="lg">
            Inspect the contract
          </ButtonLink>
        </div>
      </Container>
    </div>
  );
}
