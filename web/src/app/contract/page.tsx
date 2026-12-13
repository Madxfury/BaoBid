import { GridBackdrop } from "@/components/grid-backdrop";
import { Container } from "@/components/ui";
import { ContractView } from "./contract-view";

export const metadata = { title: "Contract" };

export default function ContractPage() {
  return (
    <>
      <GridBackdrop />
      <Container>
        <ContractView />
      </Container>
    </>
  );
}
