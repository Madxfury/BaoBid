import type { Metadata } from "next";
import { GridBackdrop } from "@/components/grid-backdrop";
import { Container } from "@/components/ui";
import { AdminView } from "./admin-view";

export const metadata: Metadata = { title: "Admin", robots: { index: false, follow: false } };

/** The auctioneer's dashboard: list the items for the next auction. */
export default function AdminPage() {
  return (
    <>
      <GridBackdrop />
      <Container className="max-w-[96rem]">
        <AdminView />
      </Container>
    </>
  );
}
