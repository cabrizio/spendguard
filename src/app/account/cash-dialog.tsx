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
import { useAccountSnapshot } from "@/components/use-account-snapshot";
import { useMoney } from "@/components/household-currency";
import {
  cashAmountRules,
  isPostedDate,
  parseCashInput,
} from "@/lib/cash-flow/input";
import { preview, receipt } from "@/lib/cash-flow/snapshot";
import type { CashCommand, OpeningPreview } from "@/lib/supabase/cash-flow";

type Proposal = Extract<CashCommand, { action: "previewOpening" }>;

// USD keeps the spec 002 message for each field exactly. EUR households get
// the specific hints from contracts/currency.md.
const usdAmountMessages = {
  payment: "Enter $0.01 to $9,999,999.99 with at most two decimal places.",
  expectation: "Enter $0.00 to $9,999,999.99 with at most two decimal places.",
  opening:
    "Enter between -$9,999,999.99 and $9,999,999.99 with at most two decimal places.",
};
type Props = {
  title: string;
  submitLabel: string;
  onClose: () => void;
  fields?: {
    type: "opening" | "payment" | "expectation";
    date: string;
    cents?: string;
    income?: { kind: "salary" | "extra"; description: string | null };
    build: (values: {
      date: string;
      cents: string;
      description: string;
      kind: "salary" | "extra";
    }) => CashCommand;
  };
  confirmation?: CashCommand;
  onPreview?: (data: OpeningPreview, proposal: Proposal) => void;
  secondary?: { label: string; onClick: () => void };
  children?: ReactNode;
};

export function CashDialog({
  title,
  submitLabel,
  onClose,
  fields,
  confirmation,
  onPreview,
  secondary,
  children,
}: Props) {
  const { scope, canWrite, snapshot, afterSave, denyAccess, retry } =
    useAccountSnapshot();
  const router = useRouter();
  const money = useMoney();
  const modal = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  const errorId = useId();
  const [error, setError] = useState("");
  const [invalid, setInvalid] = useState("");
  const [pending, setPending] = useState(false);
  const [conflict, setConflict] = useState(false);
  // A lost response can mean a committed transaction. Freeze the command
  // (including IDs, original version and reviewed values) until resolved.
  const [unconfirmed, setUnconfirmed] = useState<CashCommand | null>(null);
  const deleting = confirmation?.action === "deleteIncome";
  const today = snapshot!.today;
  useEffect(() => {
    modal.current?.showModal();
  }, []);
  useEffect(() => {
    if (confirmation) cancel.current?.focus();
  }, [confirmation]);

  function field(name: string) {
    return {
      name,
      "aria-invalid": invalid === name,
      "aria-describedby": invalid === name ? errorId : undefined,
    };
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || pending || conflict) return;
    const form = event.currentTarget;
    function reject(name: string, message: string) {
      setInvalid(name);
      setError(message);
      const input = form.elements.namedItem(name);
      if (input instanceof HTMLInputElement) input.focus();
    }
    let command = unconfirmed ?? confirmation;
    if (!command && fields) {
      const data = new FormData(form);
      const typed = parseCashInput(
        String(data.get("amount")).trim(),
        fields.type,
        money.currency,
      );
      if (typed.error)
        return reject(
          "amount",
          money.currency === "USD"
            ? usdAmountMessages[fields.type]
            : money.hint(typed.error, cashAmountRules[fields.type]),
        );
      const cents = typed.cents;
      // An expectation belongs to a month, never to a posted date.
      let date = "";
      if (fields.type !== "expectation") {
        const posted = data.get("date");
        if (!isPostedDate(posted, today))
          return reject("date", "Choose a valid date through " + today + ".");
        date = posted;
      }
      const description = String(data.get("description") ?? "").trim();
      if ([...description].length > 80)
        return reject("description", "Use up to 80 characters.");
      command = fields.build({
        date,
        cents: String(cents),
        description,
        kind: data.get("kind") === "extra" ? "extra" : "salary",
      });
    }
    if (!command) return;
    setPending(true);
    setError("");
    setInvalid("");
    const { household, pageUserId } = scope;
    try {
      const response = await fetch("/account/write", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ household, pageUserId, ...command }),
        redirect: "error",
        signal: AbortSignal.timeout(20000),
      });
      if (response.status === 401 || response.status === 403)
        return denyAccess(response.status);
      if (response.status === 409) {
        setConflict(true);
        setError(
          "The account changed. Reload and review the latest values before trying again.",
        );
        return;
      }
      if (response.status === 400) {
        setUnconfirmed(null);
        setError("Check the amount, date and description before trying again.");
        return;
      }
      if (response.status !== 200) throw new Error();
      const data: unknown = await response.json();
      if (command.action === "previewOpening") {
        onPreview?.(preview.parse(data), command);
        return;
      }
      const saved = receipt.parse(data);
      if (
        saved.requestId !== command.requestId ||
        saved.key !==
          (command.action === "setOpening"
            ? household
            : command.action === "setExpectation"
              ? command.month
              : command.id)
      )
        throw new Error();
      afterSave(
        command.action === "setOpening"
          ? "Opening balance saved."
          : command.action === "setExpectation"
            ? "Expected salary saved."
            : command.action === "deleteIncome"
              ? "Income deleted."
              : "Income saved.",
      );
      modal.current?.close();
      if (
        command.action === "createIncome" ||
        command.action === "updateIncome"
      ) {
        const month = command.date.slice(0, 7);
        if (month !== snapshot?.statement?.month)
          router.replace(
            "/account?household=" + household + "&month=" + month + "&page=1",
          );
      }
    } catch {
      if (command.action === "previewOpening")
        setError("Couldn’t load the preview. Try again.");
      else {
        setUnconfirmed(command);
        setError(
          "Save unconfirmed. Retry the same request to avoid a duplicate.",
        );
      }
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
          Everyone in this household can see saved changes.
        </p>
        {fields && (
          <fieldset
            className="grid min-w-0 gap-3 text-sm font-medium"
            disabled={pending || conflict || !!unconfirmed}
            onChange={() => {
              setInvalid("");
              setError("");
            }}
          >
            {fields.income && (
              <label>
                Income type
                <select name="kind" defaultValue={fields.income.kind}>
                  <option value="salary">Salary</option>
                  <option value="extra">Extra income</option>
                </select>
              </label>
            )}
            <label>
              {`${fields.type === "expectation" ? "Expected salary" : "Amount"} (${money.label})`}
              <input
                {...field("amount")}
                required
                autoComplete="off"
                inputMode={fields.type === "opening" ? "text" : "decimal"}
                placeholder={money.inputValue(0)}
                defaultValue={
                  fields.cents === undefined
                    ? ""
                    : money.inputValue(BigInt(fields.cents))
                }
              />
            </label>
            {fields.type !== "expectation" && (
              <label>
                {fields.income ? "Received date" : "Effective date"}
                <input
                  type="date"
                  className="min-w-0"
                  {...field("date")}
                  required
                  max={today}
                  defaultValue={fields.date}
                />
              </label>
            )}
            {fields.income && (
              <label>
                Description
                <input
                  {...field("description")}
                  autoComplete="off"
                  placeholder="Optional source"
                  defaultValue={fields.income.description ?? ""}
                />
              </label>
            )}
          </fieldset>
        )}
        {children}
        {!canWrite && (
          <p role="status" className="text-sm">
            Waiting for an up-to-date balance before saving.
          </p>
        )}
        {error && (
          <p role="alert" id={errorId} className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {secondary && !conflict && !unconfirmed && (
            <Button
              type="button"
              className="mr-auto px-2 text-destructive"
              variant="ghost"
              disabled={pending}
              onClick={() => {
                setError("");
                secondary.onClick();
              }}
            >
              {secondary.label}
            </Button>
          )}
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
              variant={deleting ? "destructive" : "default"}
            >
              {pending ? "Working…" : unconfirmed ? "Retry" : submitLabel}
            </Button>
          )}
        </div>
      </form>
    </dialog>
  );
}
