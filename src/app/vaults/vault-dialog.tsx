"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useVaultSnapshot } from "@/components/use-vault-snapshot";
import { useMoney } from "@/components/household-currency";
import type { VaultCommand } from "@/lib/supabase/vaults";

// One modal for every vault command. A lost response may mean a committed
// write, so the command (with its IDs) is frozen until it is resolved.
export type FieldErrors = { name: string; message: string } | null;
type Props = {
  title: string;
  submitLabel: string;
  onClose: () => void;
  // Returns a command, or a field error to show next to the input.
  build?: (form: FormData) => VaultCommand | FieldErrors;
  confirmation?: VaultCommand;
  destructive?: boolean;
  children?: ReactNode;
};

type Format = (cents: string) => string;
const reasons: Record<
  string,
  (body: Record<string, string>, money: Format) => string
> = {
  exceeds_account: (b, money) =>
    "The account holds " +
    money(b.accountCents ?? "0") +
    ". Move a smaller amount.",
  exceeds_holding: (b, money) =>
    "This vault holds " + money(b.holdingCents ?? "0") + ".",
  name_taken: () => "Another open vault already uses this name.",
  limit_reached: () => "This household already has 20 open vaults.",
  vault_closed: () => "This vault is closed. The owner can reopen it.",
  vault_has_moves: () =>
    "Only a vault without moves can be deleted. Close it instead.",
  closing_move: () => "Closing moves can’t be changed.",
};

export function VaultDialog({
  title,
  submitLabel,
  onClose,
  build,
  confirmation,
  destructive,
  children,
}: Props) {
  const money = useMoney().format;
  const { scope, canWrite, afterSave, denyAccess, retry } = useVaultSnapshot();
  const router = useRouter();
  const modal = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  const errorId = useId();
  const [error, setError] = useState("");
  const [invalid, setInvalid] = useState("");
  const [pending, setPending] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState<VaultCommand | null>(null);
  // A scope change, denial or sign-out unmounts the dialog: abandon any
  // in-flight command so its late answer can never update another view.
  // Each mount gets its own controller, so a remount (React's development
  // double effects included) never inherits an aborted signal.
  const abandon = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    abandon.current = controller;
    return () => controller.abort();
  }, []);
  useEffect(() => {
    modal.current?.showModal();
    // Destructive confirmations start on Cancel, never on the action.
    if (confirmation) cancel.current?.focus();
  }, [confirmation]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || pending || conflict) return;
    const form = event.currentTarget;
    let command = unconfirmed ?? confirmation ?? null;
    if (!command && build) {
      const result = build(new FormData(form));
      if (result && "message" in result) {
        setInvalid(result.name);
        setError(result.message);
        const input = form.elements.namedItem(result.name);
        if (input instanceof HTMLElement) input.focus();
        return;
      }
      command = result;
    }
    if (!command) return;
    setPending(true);
    setError("");
    setInvalid("");
    try {
      const response = await fetch("/vaults/write", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          household: scope.household,
          pageUserId: scope.pageUserId,
          ...command,
        }),
        redirect: "error",
        signal: AbortSignal.any([
          abandon.current.signal,
          AbortSignal.timeout(20000),
        ]),
      });
      if (response.status === 401) return denyAccess(401);
      if (response.status === 403) {
        setUnconfirmed(null);
        setError(
          "You can’t make this change. Only the owner and the vault’s creator can move money out, edit or close it.",
        );
        return;
      }
      if (response.status === 409) {
        const body = await response.json().catch(() => ({}));
        const explain = reasons[body.reason];
        setUnconfirmed(null);
        if (explain) setError(explain(body, money));
        else {
          setConflict(true);
          setError(
            "The vault changed. Reload and review the latest values before trying again.",
          );
        }
        return;
      }
      if (response.status === 400) {
        setUnconfirmed(null);
        setError(
          "Check the amount, date and other details before trying again.",
        );
        return;
      }
      if (response.status !== 200) throw new Error();
      const saved = await response.json();
      if (saved.requestId !== command.requestId) throw new Error();
      afterSave(title.replace(/\?$/, "") + ": done.");
      modal.current?.close();
    } catch {
      if (abandon.current.signal.aborted) return;
      setUnconfirmed(command);
      setError(
        "Save unconfirmed. Retry the same request to avoid a duplicate.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog
      ref={modal}
      aria-labelledby={labelId}
      onClose={onClose}
      onCancel={(event) => {
        if (pending) event.preventDefault();
      }}
    >
      <form method="post" className="grid gap-4" noValidate onSubmit={submit}>
        <h2 id={labelId} className="text-xl font-bold tracking-tight">
          {title}
        </h2>
        <p className="text-sm text-muted-foreground">
          Everyone in this household can see vaults and their history.
        </p>
        <fieldset
          className="grid min-w-0 gap-3 text-sm font-medium"
          disabled={pending || conflict || !!unconfirmed}
          onChange={() => {
            setInvalid("");
            setError("");
          }}
          data-invalid={invalid || undefined}
          aria-describedby={error ? errorId : undefined}
        >
          {children}
        </fieldset>
        {!canWrite && (
          <p role="status" className="text-sm">
            Waiting for up-to-date figures before saving.
          </p>
        )}
        {error && (
          <p role="alert" id={errorId} className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            ref={cancel}
            disabled={pending}
            onClick={() => modal.current?.close()}
          >
            Cancel
          </Button>
          {conflict ? (
            <Button
              type="button"
              onClick={() => {
                modal.current?.close();
                retry();
                router.refresh();
              }}
            >
              Reload
            </Button>
          ) : (
            <Button
              type="submit"
              disabled={pending || !canWrite}
              variant={destructive ? "destructive" : "default"}
            >
              {pending ? "Working…" : unconfirmed ? "Retry" : submitLabel}
            </Button>
          )}
        </div>
      </form>
    </dialog>
  );
}
