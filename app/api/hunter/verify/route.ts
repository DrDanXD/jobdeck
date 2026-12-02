import { NextResponse } from "next/server";
import { verifyEmail } from "@/lib/hunter/engine";
import { ctx, failure, field, signedIn, unauthorized } from "@/lib/hunter/server";

export const runtime = "nodejs";
export const maxDuration = 30;

// POST { email } → VerifyResult. Never cached: a mailbox can change.
export async function POST(req: Request) {
  const { user } = await signedIn();
  if (!user) return unauthorized();

  let payload: Record<string, unknown>;
  try { payload = await req.json(); } catch { return NextResponse.json({ error: "Bad request." }, { status: 400 }); }

  const email = field(payload?.email, 254);
  if (!email) return NextResponse.json({ error: "Type an email address." }, { status: 400 });

  try {
    return NextResponse.json(await verifyEmail(email, ctx()));
  } catch (e) {
    return failure(e);
  }
}
