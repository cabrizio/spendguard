"use client";
import { useId, useState, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { invitationRequest } from "./request";

export function Invite({ household }: { household: string }) {
  const [email, setEmail] = useState("");
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const router = useRouter();
  return (
    <form
      method="post"
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        setSent(false);
        setError("");
        start(async () => {
          const result = await invitationRequest({
            action: "invite",
            household,
            email,
          });
          if (result?.ok) {
            setSent(true);
            setEmail("");
          } else if (result?.status === 400)
            setError(
              "Enter a valid address for someone outside this household.",
            );
          else if (result?.status === 429)
            setError(
              "This household has reached the hourly invitation limit. Try again later.",
            );
          else
            setError(
              "Couldn’t confirm delivery. Check the pending invitations and try again.",
            );
          router.refresh();
        });
      }}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="min-w-0 flex-1 text-sm font-semibold">
          Email address
          <input
            type="email"
            placeholder="name@example.com"
            autoComplete="email"
            className="bg-white"
            required
            maxLength={254}
            value={email}
            disabled={pending}
            onChange={(event) => {
              setEmail(event.target.value);
              setError("");
              setSent(false);
            }}
          />
        </label>
        <Button disabled={pending} className="h-11 rounded-xl">
          <Send />
          {pending ? "Sending…" : "Send invitation"}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Links expire after 48 hours. Sending again replaces the previous link.
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {sent && (
        <p role="status" className="text-sm font-semibold">
          Invitation sent.
        </p>
      )}
    </form>
  );
}

export function AccessAction({
  action,
  id,
  household,
  email,
}: {
  action: "revoke" | "remove";
  id: string;
  household: string;
  email: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  const router = useRouter();
  const revoke = action === "revoke";
  const label = revoke ? "Revoke" : "Remove";
  return (
    <>
      <Button
        variant="outline"
        aria-label={label + " " + email}
        onClick={() => {
          setFailed(false);
          dialog.current?.showModal();
        }}
      >
        {label}
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby={title}
        onCancel={(e) => {
          if (pending) e.preventDefault();
        }}
      >
        <h3 className="text-xl font-bold" id={title}>
          {revoke ? "Revoke invitation?" : "Remove member?"}
        </h3>
        <p className="mt-3 wrap-anywhere">
          <strong>{email}</strong>{" "}
          {revoke
            ? "will no longer be able to use this link."
            : "will lose access to this household. Their past expenses will stay in the ledger."}
        </p>
        {failed && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            Couldn’t confirm this change. Reload and check the list before
            trying again.
          </p>
        )}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => dialog.current?.close()}
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const result = await invitationRequest({
                  action,
                  household,
                  id,
                });
                if (!result?.ok) {
                  setFailed(true);
                  return;
                }
                dialog.current?.close();
                router.refresh();
              })
            }
          >
            {revoke ? "Revoke invitation" : "Remove member"}
          </Button>
        </div>
      </dialog>
    </>
  );
}
