import { GatewayPhoto } from "@/components/gateway-photo";
import { HeroHeadline } from "@/components/hero-headline";
import { TagPhoto } from "@/components/tag-photo";
import { AnimatedGrid } from "@/components/ui/animated-grid";
import { ButtonLink, Container } from "@/components/ui";
import { RecentResults } from "./recent-results";

const STEPS = [
  {
    title: "Press BID to raise",
    body: "The TAG's own screen shows the next price in units and in ETH. One press bids exactly that, signed by the key inside its Dabao chip. No press, no bid.",
    tag: "TAG 1",
  },
  {
    title: "Win at the hammer",
    body: "The gateway takes bids in the order they arrive. When time is up, the winning signed bid goes to the contract on Sepolia, which checks the signature itself.",
    tag: "TAG 2",
  },
  {
    title: "Press once more to pay",
    body: "The winning TAG's screen says Press BID to PAY. One press signs the payment from its own wallet. Walk away, and once the pay window ends the runner-up is asked instead.",
    tag: "TAG 1",
  },
];

const ON_CHAIN = [
  ["The bid", "EIP-712 signed on the TAG for exactly the amount its screen showed"],
  ["The hammer", "posted to the contract, which only accepts a signature from a registered TAG"],
  ["The payment", "sent from the winning TAG's own wallet, for the exact amount, straight to the seller"],
  ["The fallback", "an unpaid lot goes to the runner-up at its own signed bid, once"],
];

export default function Home() {
  return (
    <div className="relative isolate">
      <AnimatedGrid color="var(--line)" accent="var(--cobalt)" opacity={0.5} fade={false} glow={false} className="-z-10" />
      <Container className="pt-10 sm:pt-16">
        <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-10 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:gap-16">
          <div className="min-w-0">
            <HeroHeadline />
            <p className="mt-6 max-w-xl text-lg text-ink-2 sm:text-xl">
              Bid without giving your name. The room, this site and the chain only ever see &ldquo;TAG 1&rdquo; and its wallet. Each
              TAG is a hardware wallet: its Dabao chip makes its own key, signs each bid on its crypto engine, and pays for the lot
              it won on Ethereum Sepolia.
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

      <Container className="mt-24 scroll-mt-24 sm:mt-32">
        <h2 id="how-it-works" className="max-w-2xl scroll-mt-24 text-3xl font-bold sm:text-4xl">
          How a lot works
        </h2>
        <ol className="mt-10 grid gap-6 md:grid-cols-3">
          {STEPS.map((step, i) => (
            <li key={step.title} className="flex flex-col rounded-panel border border-line bg-surface p-6">
              <div className="relative flex justify-center">
                <span className="font-narrow tabular absolute left-0 top-0 text-5xl font-extrabold leading-none text-ink-3">{i + 1}</span>
                <TagPhoto label={step.tag} />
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

      <Container className="mt-24 sm:mt-32">
        <div className="grid gap-12 lg:grid-cols-2 lg:gap-16">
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
