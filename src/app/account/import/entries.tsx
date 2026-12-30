import { limits, parseExpense, type Category } from "@/lib/budget";
import { isPostedDate } from "@/lib/cash-flow/input";
import type {
  ImportCommand,
  MatchQuery,
  MatchResponse,
} from "@/lib/cash-flow/import";
import type { readPdf } from "@/lib/cash-flow/pdf-reader";

type Parsed = Awaited<ReturnType<typeof readPdf>>[number];
export type Draft = Parsed & {
  amount: string;
  chooseDirection: boolean;
  classification: "" | Category | "salary" | "extra";
  include: boolean;
  distinct: boolean;
};
export type Status = MatchResponse["results"][number]["status"];

export function draft(row: Parsed): Draft {
  const cents = Number(row.cents);
  return {
    ...row,
    chooseDirection: !row.direction,
    amount: cents
      ? Math.floor(cents / 100) + "." + String(cents % 100).padStart(2, "0")
      : "",
    classification: "",
    include: false,
    distinct: false,
  };
}

export function candidate(
  row: Draft,
  today: string,
): MatchQuery["candidates"][number] | null {
  const { id, sourceToken, date, direction } = row;
  const amount = parseExpense(row.amount);
  if (!amount || !direction || !isPostedDate(date, today) || row.unsupported)
    return null;
  return { rowId: id, sourceToken, date, direction, cents: String(amount) };
}

export function selection(
  row: Draft,
  status: Status | undefined,
  today: string,
): ImportCommand["rows"][number] | null {
  const key = candidate(row, today);
  const description = row.description.trim();
  if (
    !key ||
    !status ||
    status === "imported" ||
    (status === "possible" && !row.distinct) ||
    [...description].length > 80 ||
    !row.classification
  )
    return null;
  const common = {
    id: row.id,
    sourceToken: key.sourceToken,
    cents: key.cents,
    date: key.date,
    distinct: row.distinct,
  };
  const kind = row.classification;
  if (kind === "salary" || kind === "extra")
    return key.direction === "credit"
      ? { ...common, kind, ...(description ? { description } : {}) }
      : null;
  return key.direction === "debit" && description
    ? { ...common, kind: "expense", category: kind, payee: description }
    : null;
}

type Props = {
  row: Draft;
  status?: Status;
  today: string;
  openingDate?: string | null;
  update: (change: Partial<Draft>) => void;
};

export function Entry({ row, status, today, openingDate, update }: Props) {
  const credit = row.direction === "credit";
  const imported = status === "imported";
  const invalidDate = !isPostedDate(row.date, today);
  const invalidAmount = !parseExpense(row.amount);
  const invalidName =
    (!credit && !row.description.trim()) ||
    [...row.description.trim()].length > 80;
  const eligible = !!selection(row, status, today);
  const checkbox = "m-0 size-5 accent-primary";
  return (
    <li className="rounded-2xl border bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-semibold">
          Page {row.page} · Row {row.ordinal} ·{" "}
          {row.direction ? (credit ? "Credit" : "Debit") : "Check direction"}
        </span>
        {row.unsupported ? (
          <span>Unsupported transfer or refund · Excluded</span>
        ) : imported ? (
          <span className="rounded-lg bg-secondary px-2 py-1 text-primary">
            Already imported
          </span>
        ) : (
          status === "possible" && (
            <span className="rounded-lg bg-amber-100 px-2 py-1 text-amber-950">
              Possible match
            </span>
          )
        )}
      </div>
      <fieldset
        disabled={imported || row.unsupported}
        className="mt-4 grid min-w-0 gap-3 text-sm font-medium disabled:opacity-70 sm:grid-cols-2"
      >
        <label className="min-w-0">
          Date
          <input
            type="date"
            max={today}
            aria-invalid={invalidDate}
            value={row.date ?? ""}
            onChange={(e) => update({ date: e.target.value })}
          />
        </label>
        <label>
          Amount (USD)
          <input
            inputMode="decimal"
            aria-invalid={invalidAmount}
            value={row.amount}
            onChange={(e) => update({ amount: e.target.value })}
          />
        </label>
        {row.chooseDirection && (
          <label>
            Direction
            <select
              aria-label="Direction"
              value={row.direction ?? ""}
              onChange={(e) =>
                update({
                  direction: e.target.value as "debit" | "credit",
                  classification: "",
                })
              }
            >
              <option value="" disabled>
                Choose direction
              </option>
              <option value="debit">Debit</option>
              <option value="credit">Credit</option>
            </select>
          </label>
        )}
        <label>
          {credit ? "Description" : "Payee"}
          <input
            aria-invalid={invalidName}
            value={row.description}
            onChange={(e) => update({ description: e.target.value })}
          />
        </label>
        <label>
          {credit ? "Income type" : "Category"}
          <select
            aria-label={credit ? "Income type" : "Category"}
            value={row.classification}
            onChange={(e) =>
              update({
                classification: e.target.value as Draft["classification"],
              })
            }
          >
            <option value="">Choose {credit ? "income" : "category"}</option>
            {credit ? (
              <>
                <option value="salary">Salary</option>
                <option value="extra">Extra income</option>
              </>
            ) : (
              Object.keys(limits).map((name) => (
                <option key={name}>{name}</option>
              ))
            )}
          </select>
        </label>
      </fieldset>
      {!row.unsupported && !imported && (
        <div className="mt-2 text-sm text-destructive">
          {invalidDate && <p>Enter a valid date through today.</p>}
          {invalidAmount && (
            <p>Enter a valid amount with up to two decimal places.</p>
          )}
          {invalidName && <p>Check the name. Use up to 80 characters.</p>}
          {openingDate && row.date && row.date < openingDate && (
            <p className="text-muted-foreground">
              Before the opening date. No change to today’s cash.
            </p>
          )}
        </div>
      )}
      <div className="mt-2 flex flex-wrap justify-between gap-x-4 text-sm font-semibold">
        {status === "possible" && (
          <label className="flex min-h-11 items-center gap-2">
            <input
              className={checkbox}
              type="checkbox"
              checked={row.distinct}
              onChange={(e) =>
                update({ distinct: e.target.checked, include: false })
              }
            />
            Record as distinct
          </label>
        )}
        <label className="ml-auto flex min-h-11 items-center gap-2">
          <input
            className={checkbox}
            type="checkbox"
            disabled={!eligible}
            checked={eligible && row.include}
            onChange={(e) => update({ include: e.target.checked })}
          />
          Include
        </label>
      </div>
    </li>
  );
}
