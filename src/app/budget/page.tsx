import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { CategoryBadge, categoryStyles } from "@/components/category-badge";
import { MonthNav } from "@/components/month-nav";
import { HouseholdCurrency } from "@/components/household-currency";
import { spendingStatus } from "@/lib/budget";
import { formatMoney, type Currency } from "@/lib/money";
import { loadLedger, type LedgerParams } from "@/lib/supabase/ledger";
import { SignOut } from "../auth/forms";
import { ExpenseList } from "../expenses/expense-list";
import { LimitEditor } from "./limit-editor";

export const metadata = { title: "Monthly budget" };

function Spending({
  planned,
  spent,
  color,
  currency,
}: {
  planned: bigint;
  spent: bigint;
  color: string;
  currency: Currency;
}) {
  const { label, over, percent } = spendingStatus(planned, spent, currency);
  return (
    <div className="w-full text-sm">
      <div aria-hidden className="h-2 overflow-hidden rounded-full bg-black/8">
        <div
          className={"h-full rounded-full " + (over ? "bg-destructive" : color)}
          style={{ width: percent + "%" }}
        />
      </div>
      <div className="mt-1.5 flex flex-wrap justify-between gap-x-3 gap-y-1">
        <span className="wrap-anywhere">
          {formatMoney(spent, currency)} spent
        </span>
        <span
          className={
            "wrap-anywhere font-semibold " +
            (over ? "text-destructive" : "text-primary")
          }
        >
          {label}
        </span>
      </div>
    </div>
  );
}

function Notice({ retry }: { retry?: string }) {
  return (
    <main className="mx-auto max-w-xl p-6">
      <p role="alert" className="rounded-2xl border bg-white p-5">
        {retry ? "Couldn’t load your budget." : "This budget is unavailable."}{" "}
        <a className="text-primary underline" href={retry ?? "/households"}>
          {retry ? "Try again" : "Back to your households"}
        </a>
      </p>
    </main>
  );
}

export default async function Budget({
  searchParams,
}: {
  searchParams: Promise<LedgerParams>;
}) {
  const ledger = await loadLedger(await searchParams, "page.budget");
  if (ledger.status !== "ready")
    return (
      <Notice
        retry={ledger.status === "error" ? "/budget" + ledger.query : undefined}
      />
    );
  const {
    home,
    month,
    owner,
    planned,
    spent,
    filter,
    monthQuery,
    totals,
    currency,
  } = ledger;
  const money = (cents: bigint | string) => formatMoney(cents, currency);
  const href = "/budget?household=" + home.id + filter;
  return (
    <HouseholdCurrency currency={currency}>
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
        <h1 className="wrap-anywhere text-2xl font-bold tracking-tight sm:text-3xl">
          {home.name}
        </h1>
        <p className="mt-1 wrap-anywhere text-sm text-muted-foreground">
          {owner ? "Owner" : "Member"} · {home.time_zone} · {currency}
        </p>
        <section
          aria-label="Monthly budget"
          className="mt-5 rounded-3xl bg-[#d9efe4] p-5 sm:p-7"
        >
          <MonthNav month={month} href={href} label="Budget month" />
          <div className="mt-5 text-center" aria-live="polite">
            <p className="text-sm font-medium">Monthly budget</p>
            <p className="mt-1 wrap-anywhere text-3xl font-semibold tracking-tight text-[#103f32] sm:text-4xl">
              {money(planned)}
            </p>
            <div className="mt-4">
              {spent === 0n && !totals.some((row) => row.has_limit) ? (
                <p className="text-sm text-muted-foreground">
                  No limits set this month
                </p>
              ) : (
                <Spending
                  planned={planned}
                  spent={spent}
                  color="bg-primary"
                  currency={currency}
                />
              )}
            </div>
          </div>
        </section>
        <section className="mt-5 rounded-3xl border bg-white p-4 sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-bold tracking-tight">
              Category limits
            </h2>
            <Link
              prefetch={false}
              href={"/expenses" + monthQuery + filter}
              className="text-sm font-semibold text-primary underline"
            >
              View expenses
            </Link>
          </div>
          <p className="mt-1 mb-3 text-sm text-muted-foreground">
            {owner
              ? `Limits apply to this month only. Unset categories add ${formatMoney(0, currency, { wholeUnits: "drop-zero" })} to the total.`
              : "Only the household owner can change these limits."}
          </p>
          <ul aria-label="Category limits" className="divide-y">
            {totals.map(
              ({ category, has_limit, planned_cents, spent_cents }) => {
                const cents = has_limit ? Number(planned_cents) : undefined;
                return (
                  <li
                    key={home.id + month + category}
                    className="flex flex-wrap items-center gap-2 py-4 last:pb-0 sm:gap-4"
                  >
                    <CategoryBadge category={category} />
                    <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                      <Link
                        prefetch={false}
                        aria-label={"Filter purchases by " + category}
                        href={
                          "/budget" +
                          monthQuery +
                          "&category=" +
                          category +
                          "#purchases"
                        }
                        className="w-fit text-sm font-semibold underline decoration-primary/35 underline-offset-4 hover:text-primary sm:text-base"
                      >
                        {category}
                      </Link>
                      <span
                        className={
                          has_limit
                            ? "wrap-anywhere font-semibold"
                            : "text-sm text-muted-foreground"
                        }
                      >
                        {has_limit ? money(planned_cents) : "Not set"}
                      </span>
                    </div>
                    {owner && (
                      <LimitEditor
                        household={home.id}
                        month={month}
                        category={category}
                        cents={cents}
                      />
                    )}
                    {has_limit ? (
                      <Spending
                        planned={BigInt(planned_cents)}
                        spent={BigInt(spent_cents)}
                        color={categoryStyles[category][2]}
                        currency={currency}
                      />
                    ) : (
                      spent_cents !== "0" && (
                        <p className="w-full wrap-anywhere text-sm text-muted-foreground">
                          {money(spent_cents)} spent
                        </p>
                      )
                    )}
                  </li>
                );
              },
            )}
          </ul>
        </section>
        <ExpenseList ledger={ledger} route="/budget" />
      </main>
    </HouseholdCurrency>
  );
}
