"use client";
import { useRouter } from "next/navigation";
import { useAccountSnapshot } from "@/components/use-account-snapshot";
import {
  createContext,
  useContext,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMoney } from "@/components/household-currency";
import { isPurchaseDate } from "@/lib/budget";
import { canonicalAmount } from "@/lib/money";
import { Constants, type Database } from "@/lib/supabase/database.types";

type Purchase = Pick<
  Database["public"]["Tables"]["expenses"]["Row"],
  "id" | "payee" | "amount_cents" | "category" | "spent_on" | "version"
>;
type Props = {
  household: string;
  month: string;
  today: string;
  expense?: Purchase;
  filterCategory?: Purchase["category"];
};

type Draft = Props & { id: string };
const OpenDialog = createContext<((draft: Draft) => void) | null>(null);

// The server may refresh, remove or reorder the original list item during
// editing. Preserve the draft and its expected version above that list.
export function ExpenseDialogs({ children }: { children: ReactNode }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  return (
    <OpenDialog.Provider value={setDraft}>
      {children}
      {draft && <ExpenseDialog {...draft} onClose={() => setDraft(null)} />}
    </OpenDialog.Provider>
  );
}

export function ExpenseEditor(props: Props) {
  const { expense } = props;
  const show = useContext(OpenDialog);
  if (!show) throw new Error("Missing expense dialog provider");
  const open = () => show({ ...props, id: expense?.id ?? crypto.randomUUID() });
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
  const router = useRouter();
  const {
    scope,
    canWrite,
    afterSave,
    denyAccess,
    retry: refresh,
  } = useAccountSnapshot();
  const money = useMoney();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const errorId = useId();
  const [invalid, setInvalid] = useState("");

  const [deleting, setDeleting] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState<FormData | null>(null);
  const [conflict, setConflict] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    if (deleting) cancel.current?.focus();
  }, [deleting]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || conflict || !canWrite) return;
    const data = retry ?? new FormData(event.currentTarget);
    const payee = String(data.get("payee") ?? "").trim();
    const typed = money.parse(String(data.get("amount") ?? ""));
    const date = String(data.get("date") ?? "");
    const category = data.get("category");
    function rejectField(name: string, message: string) {
      setInvalid(name);
      setError(message);
      const field = event.currentTarget.elements.namedItem(name);
      if (field instanceof HTMLInputElement) field.focus();
    }
    if (!deleting) {
      if (!payee || [...payee].length > 80)
        return rejectField("payee", "Enter a payee of 1 to 80 characters.");
      if (typed.error) return rejectField("amount", money.hint(typed.error));
      if (!isPurchaseDate(date) || date > today)
        return rejectField(
          "date",
          "Choose a valid date on or before " + today + ".",
        );
    }
    setInvalid("");
    setPending(true);
    setError("");
    const key = {
      household,
      pageUserId: scope.pageUserId,
      id,
      version: expense?.version,
    };
    const body = deleting
      ? { ...key, action: "delete" }
      : {
          ...key,
          action: expense ? "update" : "create",
          payee,
          category,
          // The route keeps validating the canonical "1234.56" form.
          amount: canonicalAmount(typed.cents ?? 0),
          date,
        };
    const response = await fetch("/expenses/write", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    }).catch(() => null);
    if (response?.status === 204) {
      afterSave(deleting ? "Expense deleted." : "Expense saved.");
      dialog.current?.close();
      const destination = deleting ? month : date.slice(0, 7);
      if (scope.view === "summary") {
        const url =
          "/expenses?household=" +
          household +
          "&month=" +
          destination +
          (filterCategory && (deleting || category === filterCategory)
            ? "&category=" + filterCategory
            : "");
        if (window.location.pathname + window.location.search !== url)
          router.replace(url);
      } else if (month !== destination) {
        router.replace(
          "/account?household=" +
            household +
            "&month=" +
            destination +
            "&page=1",
        );
      }
      return;
    }
    setPending(false);
    if (response?.status === 401 || response?.status === 403) {
      denyAccess(response.status);
    } else if (response?.status === 409) {
      setConflict(true);
      setError("This expense has changed. Reload before continuing.");
    } else if (response?.status === 400) {
      setRetry(null);
      setError("Check the payee, amount, category and purchase date.");
    } else {
      setRetry(data);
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
        <p className="text-sm text-muted-foreground">
          Everyone in this household can see saved purchases.
        </p>
        {deleting && expense ? (
          <p role="alert" className="wrap-anywhere">
            Remove <strong>{expense.payee}</strong> for{" "}
            {money.format(expense.amount_cents)} on {expense.spent_on}? This
            can’t be undone.
          </p>
        ) : (
          <fieldset
            onChange={() => {
              setInvalid("");
              if (!retry) setError("");
            }}
            disabled={pending || conflict || !!retry}
            className="grid min-w-0 gap-3 text-sm font-medium"
          >
            <label>
              Payee
              <input
                name="payee"
                aria-invalid={invalid === "payee"}
                aria-describedby={invalid === "payee" ? errorId : undefined}
                required
                autoComplete="off"
                defaultValue={expense?.payee}
                placeholder="Store or business"
              />
            </label>
            <label>
              Amount ({money.label})
              <input
                name="amount"
                aria-invalid={invalid === "amount"}
                aria-describedby={invalid === "amount" ? errorId : undefined}
                required
                inputMode="decimal"
                autoComplete="off"
                placeholder={money.inputValue(0)}
                defaultValue={
                  expense ? money.inputValue(expense.amount_cents) : ""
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
                aria-invalid={invalid === "date"}
                aria-describedby={invalid === "date" ? errorId : undefined}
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
          <p id={errorId} role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {expense && !deleting && !conflict && !retry && (
            <Button
              disabled={pending}
              type="button"
              className="mr-auto px-2 text-destructive"
              variant="ghost"
              onClick={() => {
                setDeleting(true);
                setError("");
                setRetry(null);
              }}
            >
              <Trash2 />
              Delete
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            ref={cancel}
            disabled={pending}
            onClick={() => dialog.current?.close()}
          >
            Cancel
          </Button>
          {conflict ? (
            <Button
              type="button"
              onClick={() => {
                dialog.current?.close();
                refresh();
                router.refresh();
              }}
            >
              Reload
            </Button>
          ) : (
            <Button
              variant={deleting ? "destructive" : "default"}
              disabled={pending || !canWrite}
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
