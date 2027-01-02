"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { useMoney } from "@/components/household-currency";
import { canonicalAmount } from "@/lib/money";
import { saveLimit } from "./actions";

type Props = {
  household: string;
  month: string;
  category: string;
  cents?: number;
};

// A limit may be zero: an explicit zero differs from an unset category.
const limitRules = { allowZero: true };

export function LimitEditor({ household, month, category, cents }: Props) {
  const money = useMoney();
  const [editing, setEditing] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const trigger = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  useEffect(() => {
    if (wasEditing.current && !editing) trigger.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  if (!editing)
    return (
      <>
        {saved && (
          <span role="status" className="sr-only">
            {category} limit saved
          </span>
        )}
        <Button
          ref={trigger}
          variant="outline"
          aria-label={`${cents === undefined ? "Set" : "Edit"} ${category} limit`}
          onClick={() => {
            setSaved(false);
            setEditing(true);
          }}
        >
          {cents === undefined ? "Set" : "Edit"}
        </Button>
      </>
    );

  return (
    <form
      className="mt-1 grid w-full gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const amount = new FormData(event.currentTarget).get("amount");
        if (pending || typeof amount !== "string") return;
        const typed = money.parse(amount, limitRules);
        if (typed.error) return setError(money.hint(typed.error, limitRules));
        startTransition(async () => {
          try {
            // The action keeps validating the canonical "1234.56" form.
            const message = await saveLimit(
              household,
              month,
              category,
              canonicalAmount(typed.cents),
            );
            setError(message);
            if (!message) {
              setSaved(true);
              setEditing(false);
            }
          } catch {
            setError(
              "Couldn’t confirm the save. Check your connection and retry.",
            );
          }
        });
      }}
    >
      <label className="text-sm font-medium">
        {category} limit ({money.label})
        <input
          name="amount"
          inputMode="decimal"
          autoComplete="off"
          onChange={() => setError(null)}
          autoFocus
          readOnly={pending}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? category + "-error" : undefined}
          defaultValue={cents === undefined ? "" : money.inputValue(cents)}
          placeholder={money.inputValue(0)}
        />
      </label>
      {error && (
        <p
          id={category + "-error"}
          role="alert"
          className="text-sm text-destructive"
        >
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          disabled={pending}
          variant="ghost"
          onClick={() => {
            setEditing(false);
            setError(null);
          }}
        >
          Cancel
        </Button>
        <Button disabled={pending} type="submit">
          {pending ? "Saving…" : "Save limit"}
        </Button>
      </div>
    </form>
  );
}
