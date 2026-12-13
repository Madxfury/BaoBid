import { GridBackdrop } from "@/components/grid-backdrop";
import { Container } from "@/components/ui";
import { LotsView } from "./lots-view";

export const metadata = { title: "Lots" };

export default function LotsPage() {
  return (
    <>
      <GridBackdrop />
      <Container>
        <LotsView />
      </Container>
    </>
  );
}
