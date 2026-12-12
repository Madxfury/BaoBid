import { Container } from "@/components/ui";
import { ContractView } from "./contract-view";

export const metadata = { title: "Contract" };

export default function ContractPage() {
  return (
    <Container>
      <ContractView />
    </Container>
  );
}
