"use client";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isPurchaseDate, money, parseExpense } from "@/lib/budget";
import { Constants, type Database } from "@/lib/supabase/database.types";

type Purchase = Omit<
  Database["public"]["Tables"]["expenses"]["Row"],
  "household_id" | "created_by" | "created_at"
>;
type Props = {
  household: string;
  month: string;
  today: string;
  expense?: Purchase;
  filterCategory?: Purchase["category"];
};

export function ExpenseEditor(props: Props) {
  const { expense } = props;
  const [id, setId] = useState<string | null>(null);
  function open() {
    setId(expense?.id ?? crypto.randomUUID());
  }

  return (
    <>
      {expense ? (
        <Button
          variant="outline"
          aria-label={"Edit " + expense.payee}
          onClick={open}
        >
          Edit
        </Button>
      ) : (
        <Button className="h-11 rounded-xl" onClick={open}>
          <Plus />
          Add expense
        </Button>
      )}
      {id && <ExpenseDialog {...props} id={id} onClose={() => setId(null)} />}
    </>
  );
}

function ExpenseDialog({
  household,
  month,
  today,
  expense,
  filterCategory,
  id,
  onClose,
}: Props & { id: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();

  const [deleting, setDeleting] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(false);
  const [conflict, setConflict] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || conflict) return;
    const data = new FormData(event.currentTarget);
    const payee = String(data.get("payee") ?? "").trim();
    const amount = String(data.get("amount") ?? "").trim();
    const date = String(data.get("date") ?? "");
    const category = data.get("category");
    if (!deleting) {
      if (!payee || [...payee].length > 80)
        return setError("Enter a payee of 1 to 80 characters.");
      if (!parseExpense(amount))
        return setError(
          "Enter $0.01 to $9,999,999.99 with at most two decimal places.",
        );
      if (!isPurchaseDate(date) || date > today)
        return setError("Choose a valid date on or before " + today + ".");
    }
    setPending(true);
    setError("");
    const key = { household, id, version: expense?.version };
    const body = deleting
      ? { ...key, action: "delete" }
      : {
          ...key,
          action: expense ? "update" : "create",
          payee,
          category,
          amount,
          date,
        };
    const response = await fetch("/expenses/write", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    }).catch(() => null);
    if (response?.status === 204) {
      // A fresh document also drops cached summaries for the original month.
      const destination = deleting ? month : date.slice(0, 7);
      window.location.replace(
        "/expenses?household=" +
          household +
          "&month=" +
          destination +
          (filterCategory && (deleting || category === filterCategory)
            ? "&category=" + filterCategory
            : ""),
      );
      return;
    }
    setPending(false);
    if (
      response?.status === 409 ||
      response?.status === 403 ||
      response?.status === 401
    ) {
      setConflict(true);
      setError(
        "This expense or your access has changed. Reload before continuing.",
      );
    } else if (response?.status === 400) {
      setError("Check the payee, amount, category and purchase date.");
    } else {
      setRetry(true);
      setError(
        deleting
          ? "Deletion unconfirmed. Check your connection and retry."
          : "Unsaved draft. We couldn’t confirm the save. Check your connection and retry.",
      );
    }
  }

  const action = deleting
    ? "Confirm deletion"
    : expense
      ? "Save changes"
      : "Save expense";
  const progress = deleting ? "Deleting…" : "Saving…";
  return (
    <dialog
      onClose={onClose}
      ref={dialog}
      aria-labelledby={title}
      onCancel={(event) => {
        if (pending) event.preventDefault();
      }}
    >
      <form method="post" noValidate onSubmit={submit} className="grid gap-4">
        <h2 id={title} className="text-xl font-bold tracking-tight">
          {deleting
            ? "Delete expense?"
            : expense
              ? "Edit expense"
              : "Add expense"}
        </h2>
        {deleting && expense ? (
          <p role="alert" className="wrap-anywhere">
            Remove <strong>{expense.payee}</strong> for{" "}
            {money(expense.amount_cents)} on {expense.spent_on}? This can’t be
            undone.
          </p>
        ) : (
          <fieldset
            onChange={() => {
              if (!retry) setError("");
            }}
            disabled={pending || conflict}
            className="grid min-w-0 gap-3 text-sm font-medium"
          >
            <label>
              Payee
              <input
                name="payee"
                required
                autoComplete="off"
                defaultValue={expense?.payee}
                placeholder="Store or business"
              />
            </label>
            <label>
              Amount (USD)
              <input
                name="amount"
                required
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                defaultValue={
                  expense ? (expense.amount_cents / 100).toFixed(2) : ""
                }
              />
            </label>
            <label>
              Category
              <select
                name="category"
                defaultValue={
                  expense?.category ?? filterCategory ?? "Groceries"
                }
              >
                {Constants.public.Enums.budget_category.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>
            <label>
              Purchase date
              <input
                type="date"
                className="min-w-0"
                name="date"
                required
                max={today}
                defaultValue={
                  expense?.spent_on ??
                  (today.startsWith(month) ? today : month + "-01")
                }
              />
            </label>
          </fieldset>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {expense && !deleting && !conflict && (
            <Button
              disabled={pending}
              type="button"
              className="mr-auto px-2 text-destructive"
              variant="ghost"
              onClick={() => {
                setDeleting(true);
                setError("");
                setRetry(false);
              }}
            >
              <Trash2 />
              Delete
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => dialog.current?.close()}
          >
            Cancel
          </Button>
          {conflict ? (
            <Button type="button" onClick={() => window.location.reload()}>
              Reload
            </Button>
          ) : (
            <Button
              variant={deleting ? "destructive" : "default"}
              disabled={pending}
              type="submit"
            >
              {pending ? progress : retry ? "Retry" : action}
            </Button>
          )}
        </div>
      </form>
    </dialog>
  );
}
