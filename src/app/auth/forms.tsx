"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";

async function updateSession(payload: {
  action: "send" | "sign-out";
  email?: string;
}) {
  try {
    const response = await fetch("/auth/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return response.status;
  } catch {
    return 503;
  }
}

export function SignInForm({ retry }: { retry: boolean }) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(
    retry
      ? "That link is invalid or expired. Request a new link in this browser."
      : "",
  );
  return (
    <form
      className="grid gap-5"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        setError("");
        const status = await updateSession({ action: "send", email });
        if (status === 204) setSent(true);
        else
          setError(
            status === 400
              ? "Enter a valid email address."
              : "We couldn’t complete sign-in. Please wait a moment and try again.",
          );
        setBusy(false);
      }}
    >
      {sent ? (
        <p role="status" className="wrap-anywhere text-muted-foreground">
          Check {email} for your sign-in link. Open it in this browser to
          continue.
        </p>
      ) : (
        <>
          <p className="text-muted-foreground">
            Enter your email to sign in or create an account. We’ll send you a
            one-time sign-in link.
          </p>
          <label className="font-medium">
            Email address
            <input
              name="email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={busy}
              autoComplete="email"
              required
              maxLength={254}
            />
          </label>
        </>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {!sent && (
        <Button className="h-11" disabled={busy}>
          {busy ? "Please wait…" : "Send sign-in link"}
        </Button>
      )}
      {sent && (
        <Button
          variant="link"
          type="button"
          disabled={busy}
          onClick={() => {
            setSent(false);
            setError("");
          }}
        >
          Request another link
        </Button>
      )}
    </form>
  );
}

export function SignOut() {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <div>
      <Button
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          if ((await updateSession({ action: "sign-out" })) === 204)
            window.location.replace("/auth");
          else {
            setBusy(false);
            setFailed(true);
          }
        }}
      >
        Sign out
      </Button>
      {failed && (
        <p role="alert" className="mt-2 text-destructive">
          Sign-out failed. Try again.
        </p>
      )}
    </div>
  );
}
