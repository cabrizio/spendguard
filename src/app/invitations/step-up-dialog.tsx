"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { invitationRequest } from "./request";

// 003 FR-017: before removing a member, revoking an invitation or offering
// ownership, the owner enters a 6-digit code emailed to their verified
// address. A successful code lasts ten minutes on this device.
export function StepUpDialog({
  onVerified,
  onClose,
}: {
  onVerified: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const help = useId();
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("Sending a code to your email…");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function send() {
    setBusy(true);
    setError("");
    const result = await invitationRequest({ action: "requestCode" });
    setBusy(false);
    if (result?.ok) {
      setSent(true);
      setMessage(
        "We emailed you a 6-digit code. It works once and expires in 10 minutes.",
      );
      return;
    }
    if (result?.status === 429) {
      const body = await result.json().catch(() => null);
      setError(
        "Too many codes requested. Try again after " +
          (body?.retryAt
            ? new Date(body.retryAt).toLocaleTimeString("en-US", {
                hour: "numeric",
                minute: "2-digit",
              })
            : "an hour") +
          ".",
      );
    } else setError("Couldn’t send a code. Try again.");
    setMessage("");
  }

  useEffect(() => {
    dialog.current?.showModal();
    // Ask for a code as soon as the dialog opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void send();
  }, []);

  async function verify() {
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the 6 digits from the email.");
      return;
    }
    setBusy(true);
    setError("");
    const result = await invitationRequest({ action: "verifyCode", code });
    setBusy(false);
    if (result?.ok) {
      dialog.current?.close();
      onVerified();
      return;
    }
    const body = await result?.json().catch(() => null);
    if (result?.status === 409)
      setError(
        `That code isn’t right. ${body?.attemptsLeft ?? 0} attempts left.`,
      );
    else if (result?.status === 410) {
      setSent(false);
      setError("That code has expired. Request a new one.");
    } else setError("Couldn’t check the code. Try again.");
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={title}
      aria-describedby={help}
      onClose={onClose}
    >
      <h3 id={title} className="text-xl font-bold">
        Confirm it’s you
      </h3>
      <p id={help} className="mt-2 text-sm">
        {message}
      </p>
      <label className="mt-3 block text-sm font-semibold">
        Code
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          disabled={!sent || busy}
          aria-invalid={!!error}
          onChange={(event) => {
            setCode(event.target.value.replace(/\D/g, ""));
            setError("");
          }}
        />
      </label>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => dialog.current?.close()}
        >
          Cancel
        </Button>
        {!sent && (
          <Button variant="outline" disabled={busy} onClick={send}>
            Send a new code
          </Button>
        )}
        <Button disabled={busy || !sent} onClick={verify}>
          Confirm
        </Button>
      </div>
    </dialog>
  );
}
