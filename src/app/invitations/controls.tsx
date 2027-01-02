"use client";
import { useId, useState, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { invitationRequest } from "./request";
import { StepUpDialog } from "./step-up-dialog";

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
          else if (result?.status === 422)
            setError(
              "This address isn’t approved for SpendGuard yet. Ask the operator to approve it, then invite again.",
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
  const [confirming, setConfirming] = useState(false);
  const router = useRouter();
  const revoke = action === "revoke";
  const run = () =>
    start(async () => {
      const result = await invitationRequest({ action, household, id });
      // 003: swap this confirmation for the code dialog (one modal at a
      // time), then run the action once the code is verified.
      if (result?.status === 428) {
        dialog.current?.close();
        setConfirming(true);
        return;
      }
      if (!result?.ok) {
        setFailed(true);
        if (!dialog.current?.open) dialog.current?.showModal();
        return;
      }
      dialog.current?.close();
      router.refresh();
    });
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
          <Button variant="destructive" disabled={pending} onClick={run}>
            {revoke ? "Revoke invitation" : "Remove member"}
          </Button>
        </div>
      </dialog>
      {confirming && (
        <StepUpDialog
          onVerified={() => {
            setConfirming(false);
            run();
          }}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}

// 003 US4: hand the household to a member. Needs the emailed code.
export function OfferOwnership({
  household,
  members,
  pending: offered,
}: {
  household: string;
  members: { id: string; email: string }[];
  pending: string | null;
}) {
  const [member, setMember] = useState(members[0]?.id ?? "");
  const [busy, start] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();
  const act = (action: "offerOwnership" | "cancelOwnership") =>
    start(async () => {
      setError("");
      const result = await invitationRequest({ action, household, member });
      if (result?.status === 428) return setConfirming(true);
      if (!result?.ok)
        setError("Couldn’t confirm this change. Reload and try again.");
      router.refresh();
    });
  if (!members.length) return null;
  return (
    <div className="grid gap-3">
      {offered ? (
        <p className="text-sm">
          Waiting for <strong>{offered}</strong> to accept. The offer expires
          after 48 hours.{" "}
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => act("cancelOwnership")}
          >
            Cancel offer
          </Button>
        </p>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="min-w-0 flex-1 text-sm font-semibold">
            New owner
            <select value={member} onChange={(e) => setMember(e.target.value)}>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.email}
                </option>
              ))}
            </select>
          </label>
          <Button disabled={busy} onClick={() => act("offerOwnership")}>
            Offer ownership
          </Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        They must accept. You then become a member and can leave if you want.
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {confirming && (
        <StepUpDialog
          onVerified={() => {
            setConfirming(false);
            act("offerOwnership");
          }}
          onClose={() => setConfirming(false)}
        />
      )}
    </div>
  );
}

type Event = {
  id: number;
  kind: string;
  actor: string | null;
  subject: string | null;
  at: string;
};
const describe: Record<string, string> = {
  invitation_sent: "sent an invitation to",
  invitation_revoked: "revoked the invitation for",
  invitation_accepted: "joined as",
  invitation_refused: "declined the invitation for",
  member_removed: "removed",
  member_left: "left the household as",
  ownership_offered: "offered ownership to",
  ownership_transferred: "transferred ownership to",
  sessions_signed_out: "signed out of other devices",
};

// The owner's access activity, 50 at a time with "Show older" (FR-015).
export function Activity({
  household,
  initial,
  timeZone,
}: {
  household: string;
  initial: { events: Event[]; next: number | null };
  timeZone: string;
}) {
  const [events, setEvents] = useState(initial.events);
  const [next, setNext] = useState(initial.next);
  const [busy, start] = useTransition();
  return (
    <div>
      {!events.length && (
        <p className="mt-3 text-sm text-muted-foreground">
          No access changes yet.
        </p>
      )}
      <ol aria-label="Access activity" className="mt-2 divide-y">
        {events.map((e) => (
          <li key={e.id} className="py-2 text-sm wrap-anywhere">
            <strong>{e.actor ?? "Someone"}</strong> {describe[e.kind] ?? e.kind}
            {e.kind !== "sessions_signed_out" && e.subject
              ? " " + e.subject
              : ""}
            <span className="block text-xs text-muted-foreground">
              <time dateTime={e.at}>
                {new Date(e.at).toLocaleString("en-US", {
                  timeZone,
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </time>
            </span>
          </li>
        ))}
      </ol>
      {next && (
        <Button
          variant="outline"
          className="mt-3"
          disabled={busy}
          onClick={() =>
            start(async () => {
              const result = await invitationRequest({
                action: "activity",
                household,
                before: next,
              });
              if (!result?.ok) return;
              const page = await result.json();
              setEvents((list) => [...list, ...page.events]);
              setNext(page.next);
            })
          }
        >
          Show older
        </Button>
      )}
    </div>
  );
}

// Members leave by themselves (FR-016); the owner must transfer first.
export function LeaveHousehold({
  household,
  name,
}: {
  household: string;
  name: string;
}) {
  const [busy, start] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  return (
    <div>
      <Button
        variant="ghost"
        className="text-destructive"
        onClick={() => setConfirming(true)}
      >
        Leave household
      </Button>
      {confirming && (
        <div
          role="alertdialog"
          aria-label={"Leave " + name}
          className="mt-2 rounded-xl border bg-white p-3 text-sm"
        >
          <p>
            Leave {name}? You lose access straight away. Your entries stay with
            the household.
          </p>
          <div className="mt-2 flex gap-2">
            <Button
              variant="outline"
              autoFocus
              onClick={() => setConfirming(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() =>
                start(async () => {
                  const result = await invitationRequest({
                    action: "leave",
                    household,
                  });
                  if (result?.ok) window.location.replace("/households");
                  else setError("Couldn’t leave. Reload and try again.");
                })
              }
            >
              Leave
            </Button>
          </div>
          {error && (
            <p role="alert" className="mt-2 text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// An ownership offer waiting for the signed-in member.
export function OwnershipOfferBanner({
  household,
  name,
}: {
  household: string;
  name: string;
}) {
  const [busy, start] = useTransition();
  const [error, setError] = useState("");
  const act = (action: "acceptOwnership" | "declineOwnership") =>
    start(async () => {
      const result = await invitationRequest({ action, household });
      if (result?.ok) window.location.reload();
      else setError("Couldn’t confirm. The offer may have expired.");
    });
  return (
    <section
      aria-label="Ownership offer"
      className="mb-5 rounded-2xl border bg-[#d9efe4] p-4 text-sm"
    >
      <p>
        You’ve been offered ownership of <strong>{name}</strong>. Owners manage
        limits, access and the opening balance. The current owner becomes a
        member.
      </p>
      <div className="mt-2 flex gap-2">
        <Button disabled={busy} onClick={() => act("acceptOwnership")}>
          Accept ownership
        </Button>
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => act("declineOwnership")}
        >
          Decline
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
