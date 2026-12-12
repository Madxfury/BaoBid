import type { LotRecord, LotStatus } from "@/lib/chain";
import { lotStatus } from "@/lib/chain";
import { Pill } from "./ui";

const STATUS: Record<LotStatus, { label: string; tone: "live" | "paddle" | "cobalt" | "halt" }> = {
  paid: { label: "Paid", tone: "live" },
  waiting: { label: "Waiting for payment", tone: "paddle" },
  offered: { label: "Offered to runner-up", tone: "cobalt" },
  unpaid: { label: "Not paid", tone: "halt" },
};

export function LotStatusPill({ lot, nowMs }: { lot: LotRecord; nowMs: number | null }) {
  const s = STATUS[lotStatus(lot, nowMs ?? lot.closed.atMs)];
  return (
    <Pill tone={s.tone}>
      {s.tone === "paddle" || s.tone === "cobalt" ? <span className="size-1.5 rounded-full bg-current animate-pulse-dot" aria-hidden /> : null}
      {s.label}
    </Pill>
  );
}
