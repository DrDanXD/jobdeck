"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase-browser";

export default function Login() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [message, setMessage] = useState("");

  async function sendLink() {
    if (!email.includes("@")) {
      setState("error");
      setMessage("That doesn't look like an email address.");
      return;
    }
    setState("sending");
    const supabase = supabaseBrowser();
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
    });
    if (error) {
      setState("error");
      setMessage(error.message);
    } else {
      setState("sent");
    }
  }

  return (
    <div className="flex min-h-[70dvh] flex-col justify-center">
      <p className="eyebrow">Jobdeck</p>
      <h1 className="title mt-2 text-[26px] leading-tight">Sign in</h1>
      <p className="mt-2 text-[15px]" style={{ color: "var(--haze)" }}>
        We send a link. No password to remember.
      </p>

      {state === "sent" ? (
        <div className="card mt-8 p-5">
          <p className="text-[15px]">Link sent. Open it on this device.</p>
          <p className="data mt-2 text-[12px]" style={{ color: "var(--haze)" }}>
            {email.toUpperCase()}
          </p>
        </div>
      ) : (
        <div className="mt-8">
          <input
            type="email"
            inputMode="email"
            autoComplete="email"
            value={email}
            onChange={(e) => { setEmail(e.target.value); setState("idle"); }}
            onKeyDown={(e) => e.key === "Enter" && sendLink()}
            placeholder="you@jh.edu"
            className="w-full rounded-[12px] border border-rule bg-slate px-4 py-3.5 text-[16px] outline-none placeholder:text-haze"
          />
          <button
            onClick={sendLink}
            disabled={state === "sending"}
            className="mt-3 w-full rounded-[12px] py-3.5 text-[15px] font-medium text-ink disabled:opacity-50"
            style={{ background: "var(--indigo)", color: "#fff" }}
          >
            {state === "sending" ? "Sending" : "Send link"}
          </button>
          {state === "error" && (
            <p className="mt-3 text-[13px]" style={{ color: "var(--ember)" }}>{message}</p>
          )}
        </div>
      )}
    </div>
  );
}
