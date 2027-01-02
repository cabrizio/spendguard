"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { OpeningEditor } from "./opening-editor";
import { IncomeEditor, type IncomeDraft } from "./income-editor";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, Plus, ReceiptText } from "lucide-react";
import { MonthNav } from "@/components/month-nav";
import { useAccountSnapshot } from "@/components/use-account-snapshot";
import { useMoney } from "@/components/household-currency";
import type { CashStatement } from "@/lib/cash-flow/snapshot";
import { ExpenseEditor } from "../expenses/expense-editor";

function Totals({ period }: { period: CashStatement }) {
  const money = useMoney();
  if (period.beforeOpening) return null;
  return (
    <dl className="mt-5 grid grid-cols-2 gap-4 border-t pt-5 sm:grid-cols-3">
      {[
        ["Opening balance", period.openingCents],
        ["Salary", period.salaryCents],
        ["Extra income", period.extraCents],
        ["Total income", period.incomeCents],
        ["Expenses", period.expensesCents],
        ["Closing balance", period.closingCents],
      ].map(([label, amount]) => (
        <div key={label} className="min-w-0">
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="wrap-anywhere text-lg font-bold tracking-tight sm:text-xl">
            {money.format(amount)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function Statement({ owner }: { owner: boolean }) {
  // Keep the original entry and version even if another member moves or deletes the row.
  const [draft, setDraft] = useState<IncomeDraft | null>(null);
  const { snapshot, scope } = useAccountSnapshot();
  const money = useMoney();
  const period = snapshot?.statement;
  if (!period || !snapshot) return null;
  const { today, opening } = snapshot;
  const { month, page, rows } = period;
  const editor = { household: scope.household, month, today };
  const base = "/account?household=" + scope.household;
  const pages = base + "&month=" + month + "&page=";
  return (
    <>
      <div className="my-5 flex flex-wrap gap-2">
        <Button
          className="h-11 rounded-xl"
          onClick={() =>
            setDraft({ date: today.startsWith(month) ? today : month + "-01" })
          }
        >
          <Plus /> Add income
        </Button>
        <ExpenseEditor {...editor} />
        {owner && <OpeningEditor />}
        {draft && <IncomeEditor draft={draft} onClose={() => setDraft(null)} />}
      </div>
      <section
        aria-label="Monthly statement"
        className="rounded-3xl border bg-white p-4 sm:p-7"
      >
        <MonthNav
          month={month}
          label="Statement month"
          href={base}
          maxMonth={today.slice(0, 7)}
        />
        <p className="mt-3 text-center text-sm text-muted-foreground">
          {period.beforeOpening ? (
            <>Tracking starts on {opening.date}, after this month.</>
          ) : (
            <>
              {period.start !== month + "-01" && (
                <span className="block sm:inline">
                  Partial month<span className="hidden sm:inline"> · </span>
                </span>
              )}
              <span className="whitespace-nowrap">
                {period.start} to {period.end}
              </span>{" "}
              · {money.label}
            </>
          )}
        </p>
        <Totals period={period} />
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-sm">
          <p className="text-muted-foreground">
            {opening.assumed
              ? "Assumed starting balance of " + money.format(0)
              : "Starting balance of " +
                money.format(opening.cents) +
                " on " +
                opening.date}
          </p>
          <Link
            className="font-semibold text-primary underline"
            href={"/expenses?household=" + scope.household + "&month=" + month}
            prefetch={false}
          >
            View expenses
          </Link>
        </div>
      </section>
      {!period.beforeOpening && (
        <section
          aria-label="Activity"
          className="mt-5 rounded-3xl border bg-white p-4 sm:p-7"
        >
          <h2 className="flex items-center gap-2 text-xl font-bold tracking-tight">
            <ReceiptText size={20} /> Statement entries
          </h2>
          {!rows.length && (
            <p className="mt-5 text-sm text-muted-foreground">
              {page > 1 ? "No more entries." : "No entries this month."}
            </p>
          )}
          <ol aria-label="Statement entries" className="mt-2 divide-y">
            {rows.map((row) => {
              const transfer = row.kind === "transfer";
              const debit =
                row.kind === "expense" || (transfer && row.direction === "in");
              const type =
                row.kind === "expense"
                  ? row.category
                  : row.kind === "transfer"
                    ? (row.direction === "in"
                        ? "Transfer to "
                        : "Transfer from ") + row.vaultName
                    : row.kind === "salary"
                      ? "Salary"
                      : "Extra income";
              const title =
                row.kind === "expense" ? row.payee : row.description || type;
              return (
                <li
                  key={row.kind + row.id}
                  className="grid items-center gap-3 py-4 last:pb-0 sm:grid-cols-[1fr_45%_4rem]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      aria-hidden
                      className={
                        "rounded-full p-2 " +
                        (debit
                          ? "bg-orange-50 text-destructive"
                          : "bg-secondary text-primary")
                      }
                    >
                      {debit ? (
                        <ArrowUpRight size={18} />
                      ) : (
                        <ArrowDownLeft size={18} />
                      )}
                    </span>
                    <div className="min-w-0 wrap-anywhere">
                      <h3 className="font-bold">{title}</h3>
                      <p className="text-sm text-muted-foreground">
                        <time dateTime={row.date}>{row.date}</time>
                        {title !== type && " · " + type}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Added by {row.author}
                      </p>
                    </div>
                  </div>
                  <dl className="grid grid-cols-2 gap-3 wrap-anywhere sm:text-right">
                    <div>
                      <dt className="text-xs text-muted-foreground">
                        {debit ? "Money out" : "Money in"}
                      </dt>
                      <dd
                        className={
                          debit ? "font-semibold" : "font-semibold text-primary"
                        }
                      >
                        {debit ? "" : "+"}
                        {money.format(row.changeCents)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Balance</dt>
                      <dd className="font-semibold">
                        {money.format(row.runningCents)}
                      </dd>
                    </div>
                  </dl>
                  <div className="justify-self-end">
                    {transfer && (
                      <Link
                        className="text-sm font-semibold text-primary underline"
                        href={"/vaults?household=" + scope.household}
                        prefetch={false}
                      >
                        Open vaults
                      </Link>
                    )}
                    {row.canEdit &&
                      (row.kind === "salary" || row.kind === "extra") && (
                        <Button
                          variant="outline"
                          aria-label={"Edit " + title}
                          onClick={() =>
                            setDraft({ entry: row, date: row.date })
                          }
                        >
                          Edit
                        </Button>
                      )}
                    {row.canEdit && row.kind === "expense" && (
                      <ExpenseEditor
                        {...editor}
                        expense={{
                          id: row.id,
                          category: row.category,
                          spent_on: row.date,
                          payee: row.payee,
                          version: row.version,
                          amount_cents: -Number(row.changeCents),
                        }}
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          {(page > 1 || period.hasMore) && (
            <nav
              aria-label="Statement pages"
              className="mt-4 flex flex-wrap justify-between gap-3 border-t pt-4 text-sm font-semibold text-primary"
            >
              {page > 1 && (
                <Link prefetch={false} href={pages + (page - 1)}>
                  Previous page
                </Link>
              )}
              <span className="text-muted-foreground">Page {page}</span>
              {period.hasMore && (
                <Link prefetch={false} href={pages + (page + 1)}>
                  Next page
                </Link>
              )}
            </nav>
          )}
        </section>
      )}
    </>
  );
}
