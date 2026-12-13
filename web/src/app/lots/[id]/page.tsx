import { GridBackdrop } from "@/components/grid-backdrop";
import { Suspense } from "react";
import { Container, Skeleton } from "@/components/ui";
import { LotView } from "./lot-view";

export async function generateMetadata({ params }: PageProps<"/lots/[id]">) {
  const { id } = await params;
  return { title: `Lot ${decodeURIComponent(id).slice(0, 24)}` };
}

export default function LotPage({ params }: PageProps<"/lots/[id]">) {
  return (
    <>
      <GridBackdrop />
      <Container>
        <Suspense
          fallback={<Skeleton className="mt-14 h-96 w-full rounded-panel" />}
        >
          <Lot params={params} />
        </Suspense>
      </Container>
    </>
  );
}

async function Lot({ params }: { params: PageProps<"/lots/[id]">["params"] }) {
  const { id } = await params;
  return <LotView id={decodeURIComponent(id)} />;
}
