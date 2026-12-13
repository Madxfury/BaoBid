"use client";

import { useRef } from "react";
import { useFlowClock } from "@/components/dabao-flow";
import { GatewayWiring } from "@/components/gateway-wiring";
import { TagWiring } from "@/components/tag-wiring";

/** A wiring diagram, its signal wires lit by the same bid replay as the home page. */
export function WiringDoc({ device }: { device: "tag" | "gateway" }) {
  const ref = useRef<HTMLDivElement>(null);
  const t = useFlowClock(ref);
  return (
    <div ref={ref}>
      {device === "tag" ? <TagWiring t={t} /> : <GatewayWiring t={t} />}
    </div>
  );
}
