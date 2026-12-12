/**
 * The check code the TAG's screen shows next to "Press BID": the first and last four hex digits of
 * the digest the chip is about to sign (ERC-8213 Verifiable Signing), with the whole digest below it.
 */
export function Digest({ label, hex }: { label: string; hex: string }) {
  const h = hex.replace(/^0x/, "");
  return (
    <span className="mt-2 block w-fit max-w-full rounded-lg bg-ink px-3 py-2 text-wall">
      <span className="block font-sans text-xs font-semibold uppercase tracking-wide opacity-70">
        Check code on the TAG
      </span>
      <span className="block font-mono text-lg font-semibold tracking-wider">
        {h.slice(0, 4)}…{h.slice(-4)}
      </span>
      <span className="mt-1 block break-all font-mono text-[11px] leading-4 opacity-60">
        {label} 0x{h}
      </span>
    </span>
  );
}
