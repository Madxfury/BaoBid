import { AnimatedGrid } from "@/components/ui/animated-grid";

/** The home page's grid, behind a whole page from under the header down to the footer line. */
export function GridBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-20 bottom-0 -z-10 overflow-hidden">
      <AnimatedGrid
        color="var(--line)"
        accent="var(--cobalt)"
        opacity={0.5}
        fade={false}
        glow={false}
      />
    </div>
  );
}
