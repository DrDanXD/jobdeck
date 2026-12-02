// Route-handler glue: sign-in check, a 30-day result cache (so a repeat
// lookup costs no provider credits) and lookup history.
// Server only. Uses the session client, so row-level security applies.

import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase-server";
import type { Ctx, SourceReport } from "./types";
import { InputError } from "./types";

const CACHE_DAYS = 30;

type Mode = "person" | "domain";
type Input = Record<string, string>;

/** Trim and cap a request field. Anything that is not a string becomes "". */
export function field(v: unknown, max = 200): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

export async function signedIn() {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  return { supabase, user };
}

export const unauthorized = () => NextResponse.json({ error: "Sign in first." }, { status: 401 });

export function failure(e: unknown) {
  if (e instanceof InputError) return NextResponse.json({ error: e.message }, { status: 400 });
  console.error("hunter:", e);
  return NextResponse.json({ error: "Something broke on our side. Try again." }, { status: 500 });
}

export function ctx(): Ctx {
  return { fetch, env: process.env };
}

export async function cachedLookup<T extends { sources: SourceReport[] }>(
  req: Request,
  mode: Mode,
  pick: (payload: Record<string, unknown>) => Input,
  run: (input: Input) => Promise<T>,
  best: (result: T) => string | null,
) {
  const { supabase, user } = await signedIn();
  if (!user) return unauthorized();

  let payload: Record<string, unknown>;
  try { payload = await req.json(); } catch { return NextResponse.json({ error: "Bad request." }, { status: 400 }); }

  const input = pick(payload ?? {});
  const normal = Object.fromEntries(Object.entries(input).map(([k, v]) => [k, v.toLowerCase()]));
  const key = createHash("sha256").update(JSON.stringify([mode, normal])).digest("hex").slice(0, 40);

  if (payload.fresh !== true) {
    const since = new Date(Date.now() - CACHE_DAYS * 86_400_000).toISOString();
    const { data } = await supabase
      .from("hunter_lookups")
      .select("result")
      .eq("query_key", key)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(1);
    const saved = data?.[0]?.result as T | undefined;
    // a run where a source failed is not worth replaying: it may do better now
    if (saved && Array.isArray(saved.sources) && !saved.sources.some((s) => s.state === "error")) {
      return NextResponse.json({ ...saved, cached: true });
    }
  }

  try {
    const result = await run(input);
    // History is best-effort: before supabase/hunter.sql has been run the
    // table does not exist, and the lookup must still answer.
    await supabase.from("hunter_lookups").insert({
      owner_id: user.id, mode, query_key: key, query: input, result, best_email: best(result),
    });
    return NextResponse.json(result);
  } catch (e) {
    return failure(e);
  }
}
