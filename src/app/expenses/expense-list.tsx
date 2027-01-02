import Link from "next/link";
import { createHash } from "node:crypto";
import { ReceiptText } from "lucide-react";
import { CategoryBadge } from "@/components/category-badge";
import { formatMoney } from "@/lib/money";
import type { Ledger } from "@/lib/supabase/ledger";
import { ExpenseEditor } from "./expense-editor";

function creator(userId: string, ledger: Ledger) {
  if (userId === ledger.userId) return "you";
  if (userId === ledger.home.owner_id) return "owner";
  // Distinguish contributors without exposing emails or global account IDs.
  const alias = createHash("sha256")
    .update(ledger.home.id + ":" + userId)
    .digest("hex")
    .slice(0, 8);
  return "member " + alias;
}

export function ExpenseList({
  ledger,
  route,
}: {
  ledger: Ledger;
  route: "/expenses" | "/budget";
}) {
  const {
    home,
    owner,
    userId,
    month,
    today,
    category,
    rows,
    totals,
    page,
    hasMore,
    filter,
    monthQuery,
  } = ledger;
  const editable = route === "/expenses";
  const editor = { household: home.id, month, today, filterCategory: category };
  const base = route + monthQuery;
  const selected = totals.find((row) => row.category === category);
  return (
    <section
      id="purchases"
      aria-labelledby="purchases-heading"
      className="mt-5 rounded-3xl border bg-white p-4 sm:p-7"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="purchases-heading" className="text-xl font-bold tracking-tight">
          {editable ? "Expenses" : "Monthly purchases"}
        </h2>
        {editable && month <= today.slice(0, 7) && (
          <ExpenseEditor key={base + filter} {...editor} />
        )}
      </div>
      <nav
        aria-label="Filter by category"
        className="mt-4 flex flex-wrap gap-2"
      >
        {[undefined, ...totals.map((row) => row.category)].map((item) => (
          <Link
            key={item ?? "all"}
            prefetch={false}
            href={base + (item ? "&category=" + item : "") + "#purchases"}
            aria-current={item === category ? "page" : undefined}
            className="rounded-full border px-3 py-2 text-sm font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:border-primary aria-[current=page]:bg-primary aria-[current=page]:text-white"
          >
            {item ?? "All categories"}
          </Link>
        ))}
      </nav>
      {selected && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-secondary px-3 py-2 text-sm">
          <span className="wrap-anywhere">
            {category} spent ·{" "}
            <strong>
              {formatMoney(selected.spent_cents, ledger.currency)}
            </strong>
          </span>
          <Link
            prefetch={false}
            href={base + "#purchases"}
            className="font-semibold text-primary underline"
          >
            Clear filter
          </Link>
        </div>
      )}
      {rows.length === 0 && (
        <div className="py-8 text-center text-sm text-muted-foreground">
          <ReceiptText aria-hidden className="mx-auto mb-3" size={32} />
          {page > 1
            ? "No more expenses."
            : month > today.slice(0, 7)
              ? "You can add expenses when this month begins."
              : category
                ? "No " + category + " expenses this month."
                : "No expenses this month."}
        </div>
      )}
      <ul aria-label="Purchases" className="mt-3 divide-y">
        {rows.map(({ created_by, ...expense }) => (
          <li
            key={expense.id}
            className="flex items-center gap-3 py-4 last:pb-0 sm:gap-4"
          >
            <CategoryBadge category={expense.category} />
            <div className="min-w-0 flex-1">
              <h3 className="font-semibold wrap-anywhere">{expense.payee}</h3>
              <p className="text-sm text-muted-foreground">
                {expense.category} ·{" "}
                <time dateTime={expense.spent_on}>
                  {new Date(expense.spent_on + "T00:00:00Z").toLocaleDateString(
                    "en-US",
                    {
                      month: "short",
                      day: "numeric",
                      timeZone: "UTC",
                    },
                  )}
                </time>
              </p>
              <p className="text-xs text-muted-foreground">
                Added by {creator(created_by, ledger)}
                {expense.goal_vault_id && " · Paid from a goal vault"}
              </p>
            </div>
            <div className="flex max-w-[46%] flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-4">
              <span className="wrap-anywhere font-semibold">
                {formatMoney(expense.amount_cents, ledger.currency)}
              </span>
              {editable && (owner || created_by === userId) && (
                <ExpenseEditor {...editor} expense={expense} />
              )}
            </div>
          </li>
        ))}
      </ul>
      {(page > 1 || hasMore) && (
        <nav
          aria-label="Expense pages"
          className="mt-5 flex justify-between border-t pt-4 text-sm font-semibold text-primary"
        >
          {page > 1 && (
            <Link
              prefetch={false}
              href={base + filter + "&page=" + (page - 1) + "#purchases"}
            >
              Newer expenses
            </Link>
          )}
          {hasMore && (
            <Link
              prefetch={false}
              className="ml-auto"
              href={base + filter + "&page=" + (page + 1) + "#purchases"}
            >
              Older expenses
            </Link>
          )}
        </nav>
      )}
    </section>
  );
}
