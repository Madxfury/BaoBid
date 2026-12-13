import { GridBackdrop } from "@/components/grid-backdrop";
import { Suspense } from "react";
import { Container, Skeleton } from "@/components/ui";
import { TagView } from "./tag-view";

export async function generateMetadata({ params }: PageProps<"/tags/[n]">) {
  const { n } = await params;
  return { title: `TAG ${decodeURIComponent(n).slice(0, 4)}` };
}

/** The page a TAG's NFC sticker opens: https://baobid.vercel.app/tags/1 */
export default function TagPage({ params }: PageProps<"/tags/[n]">) {
  return (
    <>
      <GridBackdrop />
      <Container>
        <Suspense
          fallback={<Skeleton className="mt-14 h-96 w-full rounded-panel" />}
        >
          <Tag params={params} />
        </Suspense>
      </Container>
    </>
  );
}

async function Tag({ params }: { params: PageProps<"/tags/[n]">["params"] }) {
  const { n } = await params;
  return <TagView n={Number(decodeURIComponent(n))} />;
}
