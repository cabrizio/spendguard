"use client";

import { useRef, useState } from "react";
import { isConfigured } from "@/lib/supabase/config";
import {
  ArrowRight,
  CalendarDays,
  Car,
  House,
  Plus,
  Popcorn,
  Shapes,
  ShieldCheck,
  ShoppingBasket,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  limits,
  parseExpense,
  summarize,
  type Expense,
  type Category,
} from "@/lib/budget";

const categories = Object.keys(limits) as Category[];
const styles = {
  Housing: [House, "bg-[#dcf0e6] text-[#21694e]", "bg-[#439a79]"],
  Groceries: [ShoppingBasket, "bg-[#ffeed2] text-[#98550c]", "bg-[#eda648]"],
  Transport: [Car, "bg-[#e2ecfe] text-[#315ea2]", "bg-[#729ad8]"],
  Leisure: [Popcorn, "bg-[#f0e7fc] text-[#7846a7]", "bg-[#ab8cda]"],
  Other: [Shapes, "bg-[#fce7df] text-[#9c4929]", "bg-[#e58d73]"],
} as const;

const samples: Expense[] = [
  { payee: "Whole Foods", category: "Groceries", cents: 8642, day: 18 },
  { payee: "Shell", category: "Transport", cents: 4820, day: 17 },
  { payee: "Movie night", category: "Leisure", cents: 3200, day: 16 },
  { payee: "Target", category: "Other", cents: 6790, day: 15 },
  { payee: "Farmers Market", category: "Groceries", cents: 5430, day: 14 },
  { payee: "Transit passes", category: "Transport", cents: 16000, day: 10 },
  { payee: "Summer camp", category: "Leisure", cents: 22500, day: 8 },
  { payee: "Costco", category: "Groceries", cents: 34268, day: 3 },
  { payee: "Rent", category: "Housing", cents: 180000, day: 1 },
];
const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
const money = (cents: number) => usd.format(cents / 100);

function Badge({ category }: { category: Category }) {
  const [Icon, tint] = styles[category];
  return (
    <span
      className={`grid size-10 shrink-0 place-items-center rounded-xl ${tint}`}
    >
      <Icon size={20} aria-hidden />
    </span>
  );
}

function Meter({
  spent,
  limit,
  color,
}: {
  spent: number;
  limit: number;
  color: string;
}) {
  return (
    <div className="h-2 overflow-hidden rounded-full bg-black/8" aria-hidden>
      <div
        className={`h-full rounded-full ${color}`}
        style={{ width: Math.min(100, (spent / limit) * 100) + "%" }}
      />
    </div>
  );
}

export default function Dashboard() {
  const [entries, setEntries] = useState(samples);
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const { spent, planned, remaining } = summarize(entries);
  return (
    <>
      <header className="border-b bg-white">
        <div className="mx-auto flex h-18 max-w-6xl items-center justify-between px-4 sm:px-8">
          <div className="flex items-center gap-2 text-xl font-bold tracking-tight sm:text-2xl">
            <ShieldCheck className="size-8 fill-primary text-white rounded-xl bg-primary p-1" />
            SpendGuard
          </div>
          <div className="flex items-center gap-3 text-sm font-medium">
            <span className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold text-secondary-foreground">
              Demo
            </span>
            <span className="hidden sm:inline">Maple household</span>
            {isConfigured() && (
              <Button asChild size="sm" variant="outline">
                <a href="/auth">Sign in</a>
              </Button>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-7 sm:px-8 sm:py-10">
        <div className="mb-6 flex items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold tracking-tight sm:text-3xl">
              Family overview
            </h1>
            <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
              <CalendarDays size={16} />
              June 2026
            </p>
          </div>
          <Button
            className="h-11 rounded-xl sm:px-5"
            onClick={() => dialog.current?.showModal()}
          >
            <Plus />
            Add expense
          </Button>
        </div>
        <section className="relative isolate overflow-hidden rounded-3xl bg-[#d9efe4] p-6 sm:p-9">
          <div
            aria-hidden
            className="absolute inset-0 -z-10 hidden bg-[url(/valley.svg)] bg-size-[auto_100%] bg-right bg-no-repeat [mask-image:linear-gradient(to_right,transparent_38%,black_65%)] sm:block"
          />
          <div className="max-w-sm sm:w-[44%]">
            <div aria-live="polite">
              <h2 className="font-medium">
                {remaining < 0 ? "Over budget" : "Left to spend"}
              </h2>
              <p className="mt-1 mb-6 text-4xl font-semibold tracking-tight text-[#103f32] sm:text-5xl">
                {money(Math.abs(remaining))}
              </p>
            </div>
            <Meter spent={spent} limit={planned} color="bg-primary" />
            <div className="mt-3 flex flex-wrap justify-between gap-1 text-sm">
              <span>
                <b>{money(spent)}</b> spent
              </span>
              <span>{money(planned)} budget</span>
            </div>
          </div>
        </section>
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <section className="rounded-3xl border bg-white p-5 sm:p-7">
            <h2 className="mb-6 text-xl font-bold tracking-tight">
              Category budgets
            </h2>
            <ul className="space-y-6">
              {categories.map((category) => {
                const used = entries
                  .filter((item) => item.category === category)
                  .reduce((sum, item) => sum + item.cents, 0);
                const limit = limits[category];
                return (
                  <li key={category} className="flex items-center gap-3">
                    <Badge category={category} />
                    <div className="grow">
                      <div className="mb-2 flex flex-wrap justify-between gap-1 text-sm font-semibold">
                        <span>{category}</span>
                        <span>
                          {money(used)}{" "}
                          <span className="font-normal text-muted-foreground">
                            / {money(limit)}
                          </span>
                        </span>
                      </div>
                      <Meter
                        spent={used}
                        limit={limit}
                        color={styles[category][2]}
                      />
                      {used > limit && (
                        <p className="mt-1 text-xs text-destructive">
                          {money(used - limit)} over
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
          <section className="rounded-3xl border bg-white p-5 sm:p-7">
            <div className="mb-2 flex flex-wrap items-center justify-between">
              <h2 className="text-xl font-bold tracking-tight">
                {showAll ? "All expenses" : "Recent expenses"}
              </h2>
              <Button
                variant="link"
                className="px-0"
                aria-expanded={showAll}
                onClick={() => setShowAll(!showAll)}
              >
                {showAll ? "Show less" : "View all"}
                <ArrowRight />
              </Button>
            </div>
            <ul className="divide-y">
              {entries.slice(0, showAll ? entries.length : 5).map((item, i) => (
                <li
                  className="flex flex-wrap items-center gap-3 py-3 last:pb-0"
                  key={i}
                >
                  <Badge category={item.category} />
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="wrap-anywhere font-semibold">{item.payee}</p>
                    <p className="text-xs text-muted-foreground">
                      {item.category} · Jun {item.day}
                    </p>
                  </div>
                  <span className="text-sm font-semibold">
                    −{money(item.cents)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
        <p className="mt-6 text-center text-sm text-muted-foreground">
          Sample household · Changes reset when you refresh.
        </p>
      </main>
      <dialog
        ref={dialog}
        aria-labelledby="expense-title"
        onClose={() => setError("")}
      >
        <div className="flex items-center justify-between">
          <h2 id="expense-title" className="text-xl font-semibold">
            Add expense
          </h2>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Close"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </Button>
        </div>
        <p className="my-4 text-sm text-muted-foreground">
          June 18, 2026 · Use sample data only. Refresh to reset.
        </p>
        <form
          className="grid gap-4 text-sm font-medium"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const payee = String(data.get("payee")).trim();
            const cents = parseExpense(String(data.get("amount")).trim());
            if (!payee) return setError("Enter a payee.");
            if (!cents)
              return setError(
                "Enter $0.01 to $9,999,999.99 with up to two decimal places, without commas.",
              );
            setEntries([
              {
                payee,
                cents,
                category: data.get("category") as Category,
                day: 18,
              },
              ...entries,
            ]);
            event.currentTarget.reset();
            dialog.current?.close();
          }}
        >
          <label>
            Payee
            <input name="payee" required maxLength={80} autoComplete="off" />
          </label>
          <label>
            Amount (USD)
            <input
              name="amount"
              required
              inputMode="decimal"
              placeholder="0.00"
            />
          </label>
          <label>
            Category
            <select name="category" defaultValue="Groceries">
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" className="h-11">
            Add to demo
          </Button>
        </form>
      </dialog>
    </>
  );
}
