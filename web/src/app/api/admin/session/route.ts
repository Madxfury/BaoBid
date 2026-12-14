import {
  adminConfigured,
  clearedCookie,
  clearFailedSignIns,
  FAIL_WINDOW_MS,
  isAdmin,
  noteFailedSignIn,
  passwordHint,
  passwordMatches,
  sessionCookie,
  signInBlocked,
} from "@/lib/admin-auth";
import { storeKind } from "@/lib/kv";

const noStore = { "Cache-Control": "no-store" };

/** Whether this browser is signed in to the admin dashboard. */
export async function GET(req: Request) {
  const signedIn = isAdmin(req);
  return Response.json(
    { signedIn, configured: adminConfigured(), store: storeKind, hint: signedIn ? null : passwordHint() },
    { headers: noStore },
  );
}

/** { password } */
export async function POST(req: Request) {
  if (!adminConfigured()) {
    return Response.json({ error: "The admin dashboard is not set up: ADMIN_PASSWORD is missing." }, { status: 503, headers: noStore });
  }
  if (await signInBlocked(req)) {
    return Response.json(
      { error: "Too many wrong passwords from here. Try again in 15 minutes." },
      { status: 429, headers: { ...noStore, "Retry-After": String(FAIL_WINDOW_MS / 1000) } },
    );
  }
  const b = (await req.json().catch(() => ({}))) as { password?: unknown };
  if (typeof b.password !== "string" || !passwordMatches(b.password)) {
    await noteFailedSignIn(req);
    await new Promise((r) => setTimeout(r, 800)); // slows down guessing
    return Response.json({ error: "That password is not right." }, { status: 401, headers: noStore });
  }
  await clearFailedSignIns(req);
  return Response.json({ signedIn: true }, { headers: { ...noStore, "Set-Cookie": sessionCookie() } });
}

export async function DELETE() {
  return Response.json({ signedIn: false }, { headers: { ...noStore, "Set-Cookie": clearedCookie() } });
}
