import { Container } from "@/components/ui";
import { TagsView } from "./tags-view";

export const metadata = { title: "TAGs" };

export default function TagsPage() {
  return (
    <Container>
      <TagsView />
    </Container>
  );
}
