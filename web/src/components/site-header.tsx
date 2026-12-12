"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useState } from "react";
import { config } from "@/lib/config";
import { Wordmark } from "./brand";
import { buttonClass } from "./ui";

const NAV = [
  { href: "/lots", label: "Lots" },
  { href: "/tags", label: "TAGs" },
  { href: "/contract", label: "Contract" },
];

const isActive = (pathname: string | null, href: string) => !!pathname && (pathname === href || pathname.startsWith(`${href}/`));

/** The link list; `pathname` is null in the prerendered shell, before URL data streams in. */
function NavItems({ pathname, variant, onNavigate }: { pathname: string | null; variant: "bar" | "sheet"; onNavigate?: () => void }) {
  if (variant === "sheet") {
    return (
      <ul className="flex flex-col">
        {NAV.map((item) => (
          <li key={item.href}>
            <Link
              href={item.href}
              onClick={onNavigate}
              aria-current={isActive(pathname, item.href) ? "page" : undefined}
              className="flex h-12 items-center border-b border-line text-base font-medium text-ink-2 aria-[current=page]:text-ink"
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <>
      {NAV.map((item) => {
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className="relative rounded-md px-3 py-2 text-[0.9375rem] font-medium text-ink-2 transition-colors hover:text-ink aria-[current=page]:text-ink"
          >
            {item.label}
            {active ? <span className="absolute inset-x-3 -bottom-[13px] h-[3px] rounded-full bg-paddle" aria-hidden /> : null}
          </Link>
        );
      })}
    </>
  );
}

function ActiveNavItems(props: { variant: "bar" | "sheet"; onNavigate?: () => void }) {
  const pathname = usePathname();
  return <NavItems pathname={pathname} {...props} />;
}

function SourceLink({ size = "sm" }: { size?: "sm" | "md" }) {
  return (
    <a href={config.repo} target="_blank" rel="noreferrer" className={buttonClass("outline", size)}>
      <svg viewBox="0 0 16 16" className="size-4" fill="currentColor" aria-hidden>
        <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
      </svg>
      Source
    </a>
  );
}

export function SiteHeader() {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-wall/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 w-full max-w-[76rem] items-center gap-6 px-4 sm:px-6 lg:px-8">
        <Link href="/" className="shrink-0 rounded-md" aria-label="BaoBid home">
          <Wordmark />
        </Link>

        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          <Suspense fallback={<NavItems pathname={null} variant="bar" />}>
            <ActiveNavItems variant="bar" />
          </Suspense>
        </nav>

        <div className="ml-auto flex items-center gap-2">
          <span className="hidden items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink-2 lg:inline-flex">
            <span className="size-1.5 rounded-full bg-cobalt" aria-hidden />
            {config.chainName} testnet
          </span>
          <div className="hidden sm:block">
            <SourceLink />
          </div>
          <button
            type="button"
            className="inline-flex size-10 items-center justify-center rounded-lg text-ink hover:bg-surface-2 md:hidden"
            aria-expanded={menuOpen}
            aria-controls="mobile-nav"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            onClick={() => setMenuOpen((v) => !v)}
          >
            <svg viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
              {menuOpen ? <path d="M5 5l10 10M15 5L5 15" /> : <path d="M3 6h14M3 10h14M3 14h14" />}
            </svg>
          </button>
        </div>
      </div>

      {menuOpen ? (
        <nav id="mobile-nav" aria-label="Main" className="border-t border-line bg-wall px-4 pb-4 pt-2 md:hidden">
          <Suspense fallback={<NavItems pathname={null} variant="sheet" />}>
            <ActiveNavItems variant="sheet" onNavigate={() => setMenuOpen(false)} />
          </Suspense>
          <div className="mt-4">
            <SourceLink size="md" />
          </div>
        </nav>
      ) : null}
    </header>
  );
}
