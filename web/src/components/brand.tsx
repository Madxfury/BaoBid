import Image from "next/image";

/** The BaoBid logo: the Ethereum mark held between two hands, on a hexagon. */
export function BrandMark({ className = "size-10" }: { className?: string }) {
  return (
    <span className={`relative inline-block shrink-0 ${className}`}>
      <Image src="/images/logo.png" alt="" fill sizes="64px" className="object-contain" priority />
    </span>
  );
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2">
      <BrandMark className="size-10" />
      <span className="font-wide text-[1.35rem] font-extrabold tracking-[-0.03em]">BaoBid</span>
    </span>
  );
}
