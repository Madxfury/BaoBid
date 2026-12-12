import Image from "next/image";

/** A TAG, photographed: XIAO ESP32-C3 and Dabao in one case, with its label printed by the page. */
export function TagPhoto({ label, className = "h-56", sizes = "180px" }: { label: string; className?: string; sizes?: string }) {
  return (
    <div className={`relative aspect-[1086/1448] ${className}`}>
      <Image
        src="/images/tag-cutout.png"
        alt={`${label}: a BaoBid paddle with its BID button, slide switch and status light`}
        width={1086}
        height={1448}
        sizes={sizes}
        className="h-full w-full object-contain"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute flex items-center justify-center text-[9px] font-extrabold leading-none tracking-[0.025em] text-[#171b16]"
        style={{ left: "36.4%", top: "90.8%", width: "25.5%", height: "5.4%" }}
      >
        {label}
      </span>
    </div>
  );
}
