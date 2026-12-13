import { GridBackdrop } from "@/components/grid-backdrop";
import { Container } from "@/components/ui";
import { WiringDoc } from "./wiring-doc";

export const metadata = { title: "Docs" };

export default function DocsPage() {
  return (
    <>
      <GridBackdrop />
      <Container className="pt-10 sm:pt-14">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-ink-3">
          Docs
        </p>
        <h1 className="mt-3 text-3xl font-bold sm:text-4xl">Hardware</h1>
        <p className="mt-4 max-w-2xl text-lg text-ink-2">
          How the TAGs and the gateway are wired. Each TAG is a Dabao and a XIAO
          ESP32-C3 in one case: the Dabao owns the BID button, the status light
          and the screen, and the XIAO only gets a UART, which it passes to
          Bluetooth. The gateway is an ESP32 that runs the room.
        </p>
        <section id="tag-wiring" className="mt-12 scroll-mt-24">
          <h2 className="text-2xl font-bold">TAG wiring, pin to pin</h2>
          <p className="mt-2 max-w-2xl text-ink-2">
            Fifteen wires. Hover a wire, or its row in the list, to pick it out.
          </p>
          <div className="mt-6">
            <WiringDoc device="tag" />
          </div>
        </section>

        <section id="gateway-wiring" className="mt-16 scroll-mt-24">
          <h2 className="text-2xl font-bold">Gateway wiring, pin to pin</h2>
          <p className="mt-2 max-w-2xl text-ink-2">
            Twelve wires on an ESP32 DevKit. The ESP32 always runs from USB, so
            Bluetooth and the auction keep going with the switch OFF; the switch
            only feeds the screen and the buzzer.
          </p>
          <div className="mt-6">
            <WiringDoc device="gateway" />
          </div>
        </section>
      </Container>
    </>
  );
}
