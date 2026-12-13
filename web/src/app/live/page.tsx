import { Container } from "@/components/ui";
import { LiveView } from "./live-view";

export const metadata = { title: "Live auction" };

/** The room's big screen, fed by the auctioneer's laptop as bids land. */
export default function LivePage() {
  return (
    <Container className="max-w-[96rem]">
      <LiveView />
    </Container>
  );
}
