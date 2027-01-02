import { AccountSummary } from "@/components/account-summary";
import { ExpenseDialogs } from "./expense-editor";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { MonthNav } from "@/components/month-nav";
import { spendingStatus } from "@/lib/budget";
import { formatMoney } from "@/lib/money";
import { loadLedger, type LedgerParams } from "@/lib/supabase/ledger";
import { SignOut } from "../auth/forms";
import { ExpenseList } from "./expense-list";

export const metadata = { title: "Expenses" };

function Notice({ retry }: { retry?: string }) {
  return (
    <main className="mx-auto max-w-xl p-6">
      <p role="alert" className="rounded-2xl border bg-white p-5">
        {retry
          ? "Couldn’t load your expenses. "
          : "This ledger is unavailable. "}
        <a className="text-primary underline" href={retry ?? "/households"}>
          {retry ? "Try again" : "Back to your households"}
        </a>
      </p>
    </main>
  );
}

export default async function Expenses({
  searchParams,
}: {
  searchParams: Promise<LedgerParams>;
}) {
  const ledger = await loadLedger(await searchParams, "page.expenses");
  if (ledger.status !== "ready")
    return (
      <Notice
        retry={
          ledger.status === "error" ? "/expenses" + ledger.query : undefined
        }
      />
    );
  const { home, month, owner, planned, spent, filter, monthQuery, currency } =
    ledger;
  const money = (cents: bigint) => formatMoney(cents, currency);
  const remaining = planned - spent;
  const href = "/expenses?household=" + home.id + filter;
  return (
    <main className="mx-auto max-w-3xl px-4 py-6 sm:px-8 sm:py-10">
      <header className="mb-6 flex items-center justify-between gap-2">
        <Link
          href={"/households?household=" + home.id}
          prefetch={false}
          className="flex items-center gap-2 font-semibold text-primary"
        >
          <ArrowLeft size={18} />
          Households
        </Link>
        <SignOut />
      </header>
      <AccountSummary
        home={home}
        heading={
          <div className="mb-5">
            <h1 className="wrap-anywhere text-2xl font-bold tracking-tight sm:text-3xl">
              {home.name}
            </h1>
            <p className="mt-1 wrap-anywhere text-sm text-muted-foreground">
              {owner ? "Owner" : "Member"} · {home.time_zone} · {currency}
            </p>
          </div>
        }
      >
        <section
          aria-label="Monthly budget"
          className="mt-5 rounded-3xl bg-[#d9efe4] p-5 text-[#103f32] sm:p-7"
        >
          <MonthNav month={month} href={href} label="Expense month" />
          <dl className="mt-5 grid grid-cols-2 gap-4 text-center">
            <div className="col-span-2">
              <dt className="text-sm font-medium">Budget remaining</dt>
              <dd
                className={
                  "mt-1 wrap-anywhere text-3xl font-semibold tracking-tight sm:text-4xl " +
                  (remaining < 0n ? "text-destructive" : "")
                }
              >
                {money(remaining)}
              </dd>
              {remaining < 0n && (
                <dd className="mt-1 wrap-anywhere text-sm font-semibold text-destructive">
                  {spendingStatus(planned, spent, currency).label}
                </dd>
              )}
            </div>
            <div className="border-r border-primary/20">
              <dt className="text-sm">Spent</dt>
              <dd className="wrap-anywhere font-semibold sm:text-xl">
                {money(spent)}
              </dd>
            </div>
            <div>
              <dt className="text-sm">
                <Link
                  className="underline underline-offset-2"
                  href={"/budget" + monthQuery + filter}
                  prefetch={false}
                >
                  Budget
                </Link>
              </dt>
              <dd className="wrap-anywhere font-semibold sm:text-xl">
                {money(planned)}
              </dd>
            </div>
          </dl>
        </section>
        <ExpenseDialogs key={monthQuery + filter + ledger.page}>
          <ExpenseList ledger={ledger} route="/expenses" />
        </ExpenseDialogs>
      </AccountSummary>
    </main>
  );
}
