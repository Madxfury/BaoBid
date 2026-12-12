/** The BaoBid mark: a TAG seen from the front, with its status light and BID button. */
export function PaddleMark({ className = "size-10" }: { className?: string }) {
  return (
    <svg viewBox="0 0 44 44" className={className} aria-hidden>
      <rect x="9.5" y="3.5" width="25" height="37" rx="8" fill="var(--paddle)" stroke="var(--ink)" strokeWidth="2.5" />
      <circle cx="22" cy="12.5" r="2.4" fill="var(--live)" />
      <circle cx="22" cy="27" r="6.5" fill="var(--ink)" />
      <circle cx="22" cy="27" r="3" fill="var(--paddle)" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-1.5">
      <PaddleMark className="size-9" />
      <span className="font-wide text-[1.35rem] font-extrabold tracking-[-0.03em]">BaoBid</span>
    </span>
  );
}
