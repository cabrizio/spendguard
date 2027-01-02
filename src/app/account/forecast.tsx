"use client";

import { useState } from "react";
import { TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAccountSnapshot } from "@/components/use-account-snapshot";
import { useMoney } from "@/components/household-currency";
import type { CashForecast } from "@/lib/cash-flow/snapshot";
import { CashDialog } from "./cash-dialog";

type Expectation = CashForecast["expectations"]["current"];
type Estimate = CashForecast["spending"];

const monthFormat = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const dayFormat = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const monthName = (month: string) =>
  monthFormat.format(new Date(month + "-01T00:00:00Z"));
const longDate = (date: string) =>
  dayFormat.format(new Date(date + "T00:00:00Z"));

function list(names: string[]) {
  return names.length < 3
    ? names.join(" and ")
    : names.slice(0, -1).join(", ") + " and " + names.at(-1);
}

// Show each known output on its own. Withheld outputs say so in text.
function Row({
  label,
  value,
  format,
}: {
  label: string;
  value: Estimate;
  format: (cents: string) => string;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="wrap-anywhere text-lg font-bold tracking-tight sm:text-xl">
        {value.cents === null ? "Not available" : format(value.cents)}
      </dd>
    </div>
  );
}

export function Forecast({ owner }: { owner: boolean }) {
  const { snapshot } = useAccountSnapshot();
  const money = useMoney();
  // Spec 003: net change always shows its sign, in the household currency.
  const signed = (cents: string) => money.format(cents, { sign: "always" });
  // Keep the version the owner saw. A remote change must not replace it.
  const [draft, setDraft] = useState<Expectation | null>(null);
  const forecast = snapshot?.forecast;
  if (!forecast) return null;
  const { current, target, sources, expectations, actuals } = forecast;
  const incomplete = sources.filter((source) => !source.complete);
  const closing = forecast.closing.cents;
  const unset = [expectations.current, expectations.next].filter(
    (entry) => entry.cents === null,
  );

  return (
    <section
      aria-labelledby="forecast-heading"
      className="mt-5 rounded-3xl border bg-white p-4 sm:p-7"
    >
      <h2
        id="forecast-heading"
        className="flex items-center gap-2 text-xl font-bold tracking-tight"
      >
        <TrendingUp size={20} aria-hidden /> Next month forecast
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Estimates for {monthName(target.month)}, through {longDate(target.end)}.
        Nothing here is posted to the account.
      </p>

      <h3 className="mt-5 text-sm font-semibold">
        Spending in the last three complete months
      </h3>
      <ul
        aria-label="Forecast source months"
        className="mt-2 grid gap-2 text-sm sm:grid-cols-3"
      >
        {sources.map((source) => (
          <li
            key={source.month}
            className="flex justify-between gap-2 rounded-xl bg-secondary px-3 py-2"
          >
            <span>{monthName(source.month)}</span>
            <span className="font-semibold">
              {source.cents === null
                ? "Incomplete"
                : money.format(source.cents)}
            </span>
          </li>
        ))}
      </ul>
      {incomplete.length > 0 && (
        <p className="mt-2 text-sm">
          The average needs three complete months.{" "}
          {list(incomplete.map((source) => monthName(source.month)))}{" "}
          {incomplete.length === 1 ? "is" : "are"} incomplete because tracking
          starts later.
        </p>
      )}

      <dl className="mt-5 grid grid-cols-2 gap-4 border-t pt-5 sm:grid-cols-3">
        <Row
          label="Estimated spending"
          value={forecast.spending}
          format={money.format}
        />
        <Row label="Net change" value={forecast.net} format={signed} />
        <Row
          label="Salary still due"
          value={forecast.salaryDue}
          format={money.format}
        />
        <Row
          label="Spending still to come"
          value={forecast.spendingLeft}
          format={money.format}
        />
        <Row
          label="Estimated opening balance"
          value={forecast.opening}
          format={money.format}
        />
        <Row
          label="Estimated closing balance"
          value={forecast.closing}
          format={money.format}
        />
      </dl>
      {closing !== null && BigInt(closing) < 0n && (
        <p role="note" className="mt-3 font-semibold text-destructive">
          Projected shortfall of {money.format(closing.slice(1))} by{" "}
          {longDate(target.end)}.
        </p>
      )}
      <p className="mt-3 text-sm text-muted-foreground">
        Estimated spending averages{" "}
        {list(sources.map((s) => monthName(s.month)))}. So far in{" "}
        {monthName(current.month)}: {money.format(actuals.salaryCents)} salary
        received and {money.format(actuals.expensesCents)} spent. Extra income
        is already in the account and is not expected to repeat.
      </p>

      <h3 className="mt-5 border-t pt-4 text-sm font-semibold">
        Expected salary
      </h3>
      <ul className="mt-2 grid gap-2 text-sm" aria-label="Expected salary">
        {[expectations.current, expectations.next].map((entry) => (
          <li
            key={entry.month}
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <span>
              {monthName(entry.month)} ·{" "}
              <strong>
                {entry.cents === null ? "Not set" : money.format(entry.cents)}
              </strong>
            </span>
            {owner && (
              <Button
                variant="outline"
                className="h-11 rounded-xl"
                onClick={() => setDraft(entry)}
              >
                Set
                <span className="sr-only">
                  {" expected salary for " + monthName(entry.month)}
                </span>
              </Button>
            )}
          </li>
        ))}
      </ul>
      {unset.length > 0 && (
        <p className="mt-2 text-sm">
          Expected salary for {list(unset.map((e) => monthName(e.month)))} is
          not set.{" "}
          {owner
            ? `Add it to complete the forecast. ${money.format(0)} is a valid estimate.`
            : "The household owner can add it."}
        </p>
      )}

      {draft && (
        <CashDialog
          title={"Expected salary for " + monthName(draft.month)}
          submitLabel="Save expected salary"
          onClose={() => setDraft(null)}
          fields={{
            type: "expectation",
            date: "",
            cents: draft.cents ?? undefined,
            build: ({ cents }) => ({
              action: "setExpectation",
              requestId: crypto.randomUUID(),
              month: draft.month,
              cents,
              expectedVersion: draft.version,
            }),
          }}
        >
          <p className="text-sm text-muted-foreground">
            Enter all take-home pay you expect that month. It creates no income
            entry and only changes the forecast.
          </p>
        </CashDialog>
      )}
    </section>
  );
}
