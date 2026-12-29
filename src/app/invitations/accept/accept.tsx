"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { invitationRequest } from "../request";

export function Accept({ confirmation }: { confirmation: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  async function submit(action: "accept" | "dismiss") {
    setBusy(true);
    const response = await invitationRequest({ action, confirmation });
    if (response?.ok) {
      location.replace(response.headers.get("Location") ?? "/households");
      return;
    }
    setUnavailable(response?.status === 409);
    setFailed(true);
    setBusy(false);
  }
  if (unavailable)
    return (
      <div>
        <p role="alert">
          This invitation is unavailable for this account. Check the email
          address or request a new invitation.
        </p>
        <a className="mt-3 block text-primary underline" href="/households">
          Your households
        </a>
      </div>
    );
  return (
    <>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          Couldn’t confirm the request. Check your households before trying
          again.
        </p>
      )}
      <Button className="h-11" disabled={busy} onClick={() => submit("accept")}>
        Accept invitation
      </Button>
      <Button
        variant="outline"
        disabled={busy}
        onClick={() => submit("dismiss")}
      >
        Not now
      </Button>
    </>
  );
}
