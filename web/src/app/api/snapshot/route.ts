import { readSnapshot, snapshotToJson } from "@/lib/chain";

/*
 * The same snapshot the browser reads from Sepolia, read here instead.
 * The site only uses it when the visitor's browser cannot reach a public Sepolia RPC
 * (some phone browsers and networks block them). Cached for 10 s at the edge.
 */
export async function GET() {
  try {
    const body = snapshotToJson(await readSnapshot());
    return new Response(body, {
      headers: { "content-type": "application/json", "cache-control": "public, s-maxage=10, stale-while-revalidate=30" },
    });
  } catch {
    return Response.json({ error: "Sepolia did not answer" }, { status: 502, headers: { "cache-control": "no-store" } });
  }
}
