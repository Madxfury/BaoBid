"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { config } from "@/lib/config";
import { Wordmark } from "./brand";

const NAV = [
  { href: "/lots", label: "Lots" },
  { href: "/tags", label: "TAGs" },
  { href: "/contract", label: "Contract" },
  { href: "/docs", label: "Docs" },
];

const isActive = (pathname: string | null, href: string) =>
  !!pathname && (pathname === href || pathname.startsWith(`${href}/`));

const GitHubIcon = ({ className = "size-4" }: { className?: string }) => (
  <svg
    viewBox="0 0 16 16"
    className={className}
    fill="currentColor"
    aria-hidden
  >
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
  </svg>
);

const LockIcon = () => (
  <svg
    viewBox="0 0 20 20"
    className="size-4"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <rect x="4" y="8.5" width="12" height="8.5" rx="2" />
    <path d="M7 8.5V6.5a3 3 0 0 1 6 0v2" />
  </svg>
);

type Pill = { left: number; width: number; visible: boolean };

/**
 * The page links, with one pill behind them that slides to the link under the
 * pointer and settles back on the current page's link when the pointer leaves.
 * `pathname` is null in the prerendered shell, before URL data streams in.
 */
function BarNav({ pathname }: { pathname: string | null }) {
  const links = useRef<(HTMLAnchorElement | null)[]>([]);
  const [hover, setHover] = useState<number | null>(null);
  const [pill, setPill] = useState<Pill>({ left: 0, width: 0, visible: false });
  const [ready, setReady] = useState(false); // no slide on the first placement
  const activeIndex = NAV.findIndex((n) => isActive(pathname, n.href));

  const place = useCallback(() => {
    const i = hover ?? activeIndex;
    const el = i >= 0 ? links.current[i] : null;
    setPill((p) =>
      el
        ? { left: el.offsetLeft, width: el.offsetWidth, visible: true }
        : { ...p, visible: false },
    );
  }, [hover, activeIndex]);

  useLayoutEffect(() => {
    place();
  }, [place]);

  useEffect(() => {
    const id = requestAnimationFrame(() => setReady(true));
    window.addEventListener("resize", place);
    // the display font can arrive after the first layout and change the widths
    void document.fonts?.ready.then(place);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("resize", place);
    };
  }, [place]);

  const onHoverPill = hover !== null && hover !== activeIndex;
  return (
    <div
      className="relative flex items-center"
      onMouseLeave={() => setHover(null)}
    >
      <span
        aria-hidden
        className={`absolute inset-y-0 rounded-full ${onHoverPill ? "bg-surface-2" : "bg-paddle-soft ring-1 ring-inset ring-paddle/35"} ${ready ? "transition-[left,width,opacity,background-color] duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)]" : ""}`}
        style={{
          left: pill.left,
          width: pill.width,
          opacity: pill.visible ? 1 : 0,
        }}
      />
      {NAV.map((item, i) => (
        <Link
          key={item.href}
          ref={(el) => {
            links.current[i] = el;
          }}
          href={item.href}
          onMouseEnter={() => setHover(i)}
          onFocus={() => setHover(i)}
          onBlur={() => setHover(null)}
          aria-current={i === activeIndex ? "page" : undefined}
          className="relative z-10 rounded-full px-4 py-2 text-[0.9375rem] font-medium text-ink-2 outline-none transition-colors duration-200 hover:text-ink focus-visible:ring-2 focus-visible:ring-paddle/60 aria-[current=page]:text-ink"
        >
          {item.label}
        </Link>
      ))}
    </div>
  );
}

function ActiveBarNav() {
  return <BarNav pathname={usePathname()} />;
}

function SheetNav({
  pathname,
  onNavigate,
}: {
  pathname: string | null;
  onNavigate: () => void;
}) {
  return (
    <ul className="flex flex-col gap-1">
      {[...NAV, { href: "/admin", label: "Admin" }].map((item, i) => (
        <li
          key={item.href}
          className="animate-sheet-item"
          style={{ animationDelay: `${60 + i * 45}ms` }}
        >
          <Link
            href={item.href}
            onClick={onNavigate}
            aria-current={isActive(pathname, item.href) ? "page" : undefined}
            className="flex h-12 items-center justify-between rounded-2xl px-4 text-base font-medium text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink aria-[current=page]:bg-paddle-soft aria-[current=page]:text-ink"
          >
            {item.label}
            <span aria-hidden className="text-ink-3">
              →
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function ActiveSheetNav({ onNavigate }: { onNavigate: () => void }) {
  return <SheetNav pathname={usePathname()} onNavigate={onNavigate} />;
}

function AdminButton({
  active,
  className = "",
}: {
  active: boolean;
  className?: string;
}) {
  return (
    <Link
      href="/admin"
      aria-current={active ? "page" : undefined}
      className={`group relative h-9 items-center gap-1.5 overflow-hidden rounded-full bg-paddle px-4 text-sm font-semibold text-paddle-ink shadow-[inset_0_-2px_0_rgba(0,0,0,0.14)] outline-none transition-[transform,filter] duration-200 hover:-translate-y-px hover:brightness-[1.05] focus-visible:ring-2 focus-visible:ring-paddle/60 focus-visible:ring-offset-2 focus-visible:ring-offset-surface active:translate-y-0 aria-[current=page]:ring-2 aria-[current=page]:ring-paddle/40 aria-[current=page]:ring-offset-2 aria-[current=page]:ring-offset-surface ${className}`}
    >
      {/* a sheen that sweeps across on hover */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/45 to-transparent opacity-0 transition-[left,opacity] duration-500 ease-out group-hover:left-[120%] group-hover:opacity-100"
      />
      <LockIcon />
      Admin
    </Link>
  );
}

function ActiveAdminButton({ className }: { className?: string }) {
  return (
    <AdminButton
      active={isActive(usePathname(), "/admin")}
      className={className}
    />
  );
}

/**
 * The site's header: a floating capsule over the page. It drops in on load,
 * tightens and firms up once the page scrolls, and a pill slides between the
 * links. Phones get a menu button and a rounded sheet under the capsule.
 */
export function SiteHeader() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [menuOpen]);

  return (
    // a fixed 5rem tall band, so the page never jumps while the capsule changes size
    <header className="sticky top-0 z-40 h-20 px-3 pt-4 sm:px-5">
      <div className="animate-header-drop">
        <div
          className={`relative mx-auto flex w-full max-w-[72rem] items-center gap-3 rounded-full border pl-3 pr-2 backdrop-blur-xl transition-[height,background-color,border-color,box-shadow,transform] duration-300 sm:pl-4 ${
            scrolled
              ? "h-14 -translate-y-2 border-line-strong/70 bg-surface/90 shadow-[0_12px_32px_-14px_rgba(0,0,0,0.55)]"
              : "h-16 border-line bg-surface/60 shadow-[0_8px_24px_-18px_rgba(0,0,0,0.45)]"
          }`}
        >
          <Link
            href="/"
            className="shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-paddle/60"
            aria-label="BaoBid home"
          >
            <span className="block origin-left scale-[0.86] transition-transform duration-300 hover:scale-[0.9]">
              <Wordmark />
            </span>
          </Link>

          <nav
            aria-label="Main"
            className="absolute left-1/2 hidden -translate-x-1/2 md:block"
          >
            <Suspense fallback={<BarNav pathname={null} />}>
              <ActiveBarNav />
            </Suspense>
          </nav>

          <div className="ml-auto flex items-center gap-2">
            <span
              className="hidden items-center gap-1.5 rounded-full border border-line bg-surface-2/60 px-3 py-1.5 text-xs font-medium text-ink-2 xl:inline-flex"
              title={`Every hammer and payment is a ${config.chainName} transaction`}
            >
              <span className="relative flex size-2" aria-hidden>
                <span className="absolute inset-0 animate-ping rounded-full bg-cobalt/60" />
                <span className="relative size-2 rounded-full bg-cobalt" />
              </span>
              {config.chainName} testnet
            </span>
            <a
              href={config.repo}
              target="_blank"
              rel="noreferrer"
              title="Source on GitHub"
              className="hidden h-9 items-center gap-2 rounded-full border border-line-strong bg-surface px-4 text-sm font-semibold text-ink transition-[border-color,transform,box-shadow] duration-200 hover:-translate-y-px hover:border-ink-2 hover:shadow-[0_6px_16px_-8px_rgba(0,0,0,0.6)] sm:inline-flex"
            >
              <GitHubIcon />
              Source
            </a>
            <Suspense
              fallback={
                <AdminButton active={false} className="hidden md:inline-flex" />
              }
            >
              <ActiveAdminButton className="hidden md:inline-flex" />
            </Suspense>
            <button
              type="button"
              className="inline-flex size-10 items-center justify-center rounded-full text-ink transition-colors hover:bg-surface-2 md:hidden"
              aria-expanded={menuOpen}
              aria-controls="mobile-nav"
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              onClick={() => setMenuOpen((v) => !v)}
            >
              <svg
                viewBox="0 0 20 20"
                className="size-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                aria-hidden
              >
                <path
                  d="M3 6h14"
                  style={{ transformBox: "fill-box" }}
                  className={`origin-center transition-transform duration-300 ${menuOpen ? "translate-y-[4px] rotate-45" : ""}`}
                />
                <path
                  d="M3 10h14"
                  className={`transition-opacity duration-200 ${menuOpen ? "opacity-0" : ""}`}
                />
                <path
                  d="M3 14h14"
                  style={{ transformBox: "fill-box" }}
                  className={`origin-center transition-transform duration-300 ${menuOpen ? "-translate-y-[4px] -rotate-45" : ""}`}
                />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {menuOpen ? (
        <nav
          id="mobile-nav"
          aria-label="Main"
          className="animate-sheet-in mx-auto mt-2 w-full max-w-[72rem] origin-top rounded-[1.75rem] border border-line bg-surface/95 p-2 shadow-[0_18px_40px_-16px_rgba(0,0,0,0.6)] backdrop-blur-xl md:hidden"
        >
          <Suspense
            fallback={
              <SheetNav pathname={null} onNavigate={() => setMenuOpen(false)} />
            }
          >
            <ActiveSheetNav onNavigate={() => setMenuOpen(false)} />
          </Suspense>
          <a
            href={config.repo}
            target="_blank"
            rel="noreferrer"
            className="mt-2 flex h-12 items-center justify-center gap-2 rounded-2xl border border-line text-sm font-semibold text-ink-2 hover:text-ink"
          >
            <GitHubIcon /> Source on GitHub
          </a>
        </nav>
      ) : null}
    </header>
  );
}
