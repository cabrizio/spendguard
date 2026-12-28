import Link from "next/link";
import { ArrowLeft, ReceiptText } from "lucide-react";
import { CategoryBadge } from "@/components/category-badge";
import { MonthNav } from "@/components/month-nav";
import {
  adjacentMonth,
  householdToday,
  isMonth,
  isUuid,
  money,
} from "@/lib/budget";
import { requireUser } from "@/lib/supabase/require-user";
import { SignOut } from "../auth/forms";
import { ExpenseEditor } from "./expense-editor";

const pageSize = 25;
type Params = {
  household?: string | string[];
  month?: string | string[];
  page?: string | string[];
};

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
  searchParams: Promise<Params>;
}) {
  const { client, user } = await requireUser();
  const { household, month: requested, page = "1" } = await searchParams;
  if (
    !isUuid(household) ||
    (requested !== undefined && !isMonth(requested)) ||
    typeof page !== "string" ||
    !/^[1-9]\d{0,7}$/.test(page)
  )
    return <Notice />;
  const href = "/expenses?household=" + household;
  const retry =
    href + (requested ? "&month=" + requested : "") + "&page=" + page;
  const { data: home, error } = await client
    .from("households")
    .select("name,time_zone,owner_id")
    .eq("id", household)
    .maybeSingle();
  if (error) return <Notice retry={retry} />;
  if (!home) return <Notice />;
  const owner = home.owner_id === user.id;
  const today = householdToday(home.time_zone);
  const month = requested ?? today.slice(0, 7);
  const start = month + "-01";
  const next = adjacentMonth(month, 1);
  const offset = (Number(page) - 1) * pageSize;
  const query = client
    .from("expenses")
    .select("id,payee,amount_cents,category,spent_on,version,created_by")
    .eq("household_id", household)
    .gte("spent_on", start);
  if (next) query.lt("spent_on", next + "-01");
  const [summary, details] = await Promise.all([
    client
      .rpc("monthly_totals", { target: household, period_start: start })
      .maybeSingle(),
    query
      .order("spent_on", { ascending: false })
      .order("id")
      .range(offset, offset + pageSize),
  ]);
  if (summary.error || details.error) return <Notice retry={retry} />;
  if (!summary.data) return <Notice />;
  const { remaining_cents, planned_cents, spent_cents } = summary.data;
  const rows = details.data;
  const selected = "?household=" + household + "&month=" + month;
  const editor = { household, month, today };
  return (
    <main className="mx-auto max-w-3xl px-4 py-6 sm:px-8 sm:py-10">
      <header className="mb-6 flex items-center justify-between gap-2">
        <Link
          href={"/households?household=" + household}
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
        {owner ? "Owner" : "Member"} · {home.time_zone}
      </p>
      <section className="mt-5 rounded-3xl bg-[#d9efe4] p-5 text-[#103f32] sm:p-7">
        <MonthNav month={month} href={href} label="Expense month" />
        <dl className="mt-5 grid grid-cols-2 gap-4 text-center">
          <div className="col-span-2">
            <dt className="text-sm font-medium">Remaining</dt>
            <dd
              className={
                "mt-1 wrap-anywhere text-3xl font-semibold tracking-tight sm:text-4xl " +
                (remaining_cents.startsWith("-") ? "text-destructive" : "")
              }
            >
              {money(remaining_cents)}
            </dd>
          </div>
          <div className="border-r border-primary/20">
            <dt className="text-sm">Spent</dt>
            <dd className="wrap-anywhere font-semibold sm:text-xl">
              {money(spent_cents)}
            </dd>
          </div>
          <div>
            <dt className="text-sm">
              <Link
                className="underline underline-offset-2"
                href={"/budget" + selected}
                prefetch={false}
              >
                Budget
              </Link>
            </dt>
            <dd className="wrap-anywhere font-semibold sm:text-xl">
              {money(planned_cents)}
            </dd>
          </div>
        </dl>
      </section>
      <section className="mt-5 rounded-3xl border bg-white p-4 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-bold tracking-tight">Expenses</h2>
          {start <= today && (
            <ExpenseEditor key={household + month} {...editor} />
          )}
        </div>
        {rows.length === 0 && (
          <div className="py-8 text-center text-sm text-muted-foreground">
            <ReceiptText aria-hidden className="mx-auto mb-3" size={32} />
            {offset
              ? "No more expenses."
              : start > today
                ? "You can add expenses when this month begins."
                : "No expenses this month."}
          </div>
        )}
        <ul className="mt-3 divide-y">
          {rows.slice(0, pageSize).map(({ created_by, ...expense }) => (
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
                    {new Date(
                      expense.spent_on + "T00:00:00Z",
                    ).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      timeZone: "UTC",
                    })}
                  </time>
                </p>
                <p className="text-xs text-muted-foreground">
                  Added by{" "}
                  {created_by === user.id
                    ? "you"
                    : created_by === home.owner_id
                      ? "owner"
                      : "member"}
                </p>
              </div>
              <div className="flex max-w-[46%] flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-4">
                <span className="wrap-anywhere font-semibold">
                  {money(expense.amount_cents)}
                </span>
                {(owner || created_by === user.id) && (
                  <ExpenseEditor {...editor} expense={expense} />
                )}
              </div>
            </li>
          ))}
        </ul>
        {(offset > 0 || rows.length > pageSize) && (
          <nav
            aria-label="Expense pages"
            className="mt-5 flex justify-between border-t pt-4 text-sm font-semibold text-primary"
          >
            {offset > 0 && (
              <Link
                prefetch={false}
                href={"/expenses" + selected + "&page=" + (Number(page) - 1)}
              >
                Newer expenses
              </Link>
            )}
            {rows.length > pageSize && (
              <Link
                prefetch={false}
                className="ml-auto"
                href={"/expenses" + selected + "&page=" + (Number(page) + 1)}
              >
                Older expenses
              </Link>
            )}
          </nav>
        )}
      </section>
    </main>
  );
}
