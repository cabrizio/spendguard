import { isPurchaseDate, parseExpense } from "../budget.ts";
import type { Currency } from "../money.ts";

export type Cell = { x: number; y: number; text: string };
export type DocumentKind = "statement" | "receipt";
type Direction = "debit" | "credit";
function reject(code = "unsupported-layout", details = {}): never {
  throw Object.assign(new Error("Unsupported document"), { code, ...details });
}

function lines(page: Cell[]) {
  const result: Cell[][] = [];
  for (const cell of [...page].sort((a, b) => b.y - a.y)) {
    const line = result.at(-1);
    if (line && Math.abs(line[0].y - cell.y) <= 2) line.push(cell);
    else result.push([cell]);
  }
  return result.map((line) => line.sort((a, b) => a.x - b.x));
}
const join = (line: Cell[]) => line.map((cell) => cell.text.trim()).join(" ");

// Spec 003: slashed dates are month-first in USD documents and day-first in
// EUR documents. Either way a date whose day and month could be swapped is
// left for the reviewer. Dotted day-first dates are EUR only.
function parseDate(value: string, currency: Currency) {
  const slashed = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (slashed) {
    const [, first, second, year] = slashed;
    const [month, day] = currency === "USD" ? [first, second] : [second, first];
    if (+day <= 12 && day !== month) return null;
    value = year + "-" + month + "-" + day;
  }
  const dotted =
    currency === "EUR" && /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value);
  if (dotted) value = dotted[3] + "-" + dotted[2] + "-" + dotted[1];
  return isPurchaseDate(value) ? value : null;
}

// Currency markers. Codes and symbols beyond USD and EUR are recognized so a
// foreign mention can be flagged, never so that currency can be imported.
const markerPattern =
  /\b(USD|EUR|GBP|CAD|AUD|NZD|JPY|CHF|INR|CNY)\b|([$€£¥₹])/gi;
const symbols: Record<string, string> = {
  $: "USD",
  "€": "EUR",
  "£": "GBP",
  "¥": "JPY",
  "₹": "INR",
};
function markers(text: string) {
  return Array.from(text.matchAll(markerPattern), ([, code, symbol]) =>
    code ? code.toUpperCase() : symbols[symbol],
  );
}

type Reading = { cents: string | null; style?: "comma" | "dot"; check?: true };

// USD keeps the spec 002 rule exactly: dot decimals, optional "$".
function readUsd(text: string): Reading {
  if (!/^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text))
    return { cents: null };
  const cents = parseExpense(text.replace(/[$,]/g, ""));
  return { cents: cents === null ? null : String(cents) };
}

function cents(whole: string, fraction = "") {
  if (fraction.length > 2) return null;
  const value = parseExpense(
    whole.replace(/\D/g, "") + "." + (fraction || "0"),
  );
  return value === null ? null : String(value);
}

// EUR documents may use 1.234,56, 1 234,56 (normal, no-break or narrow
// space) or 1,234.56. The style of each amount is recorded so a document that
// mixes both can be flagged. 1.234 and 1,234 could be either, so they are
// always flagged instead of guessed.
function readEur(text: string): Reading {
  const bare = text
    .replace(/^(?:€|EUR)[  ]?/i, "")
    .replace(/[  ]?(?:€|EUR)$/i, "");
  if (/^\d{1,3}[.,]\d{3}$/.test(bare)) return { cents: null, check: true };
  let match = /^(\d{1,3}(?:\.\d{3})+|\d{1,3}(?:[   ]\d{3})+|\d+),(\d+)$/.exec(
    bare,
  );
  if (match) return { cents: cents(match[1], match[2]), style: "comma" };
  if (/^\d{1,3}(?:\.\d{3}){2,}$/.test(bare))
    return { cents: cents(bare), style: "comma" };
  match = /^(\d{1,3}(?:,\d{3})+|\d+)\.(\d+)$/.exec(bare);
  if (match) return { cents: cents(match[1], match[2]), style: "dot" };
  if (/^\d{1,3}(?:,\d{3}){2,}$/.test(bare))
    return { cents: cents(bare), style: "dot" };
  if (/^(?:\d+|\d{1,3}(?:[   ]\d{3})+)$/.test(bare))
    return { cents: cents(bare) };
  return { cents: null };
}

function proposal(
  page: number,
  ordinal: number,
  today: string,
  date: string | null,
  description: string,
  direction: Direction | null,
  reading: Reading,
  foreign: boolean,
) {
  const cents = direction && reading.cents;
  const issues: string[] = [];
  const unsupported = /\b(transfers?|refunds?)\b/i.test(description);
  if (unsupported) issues.push("Unsupported transfer or refund");
  if (!date) issues.push("Enter an unambiguous date");
  else if (date > today) issues.push("Future transaction");
  if (!direction) issues.push("Check debit or credit");
  if (!cents)
    issues.push(
      direction && reading.check
        ? "Check amount format"
        : "Enter a valid amount",
    );
  if (!description || [...description].length > 80)
    issues.push("Check description");
  if (foreign) issues.push("Foreign currency transaction");
  return {
    page,
    ordinal,
    date,
    description,
    direction,
    cents,
    issues,
    unsupported,
    foreign,
  };
}
type Proposal = ReturnType<typeof proposal>;

// Rows as laid out, before the document currency is known.
type Draft = {
  page: number;
  ordinal: number;
  date: string;
  description: string;
  direction: Direction | null;
  amount: string;
  foreign: string[];
};
type Layout = { drafts: Draft[]; stated: string[] };

function statement(pages: Cell[][][]): Layout {
  const drafts: Draft[] = [];
  // Titles, summaries and the Debit and Credit cells state the currency.
  // Descriptions never do: a card payment abroad names its own currency.
  const stated: string[] = [];
  const header = /^date description debit credit$/i;
  for (const [index, page] of pages.entries()) {
    let columns: Cell[] | undefined;
    let ordinal = 0;
    for (const line of page) {
      const label = join(line);
      if (header.test(label)) {
        if (
          line.length !== 4 ||
          line.some((c, i) => i > 0 && c.x <= line[i - 1].x)
        )
          reject();
        columns = line;
        continue;
      }
      if (
        !columns ||
        /^(?:(?:opening|closing|ending|beginning) balance|total(?:s| debits| credits)?|page \d+)(?:\s|$)/i.test(
          label,
        )
      ) {
        stated.push(...markers(label));
        continue;
      }
      const fields: string[][] = [[], [], [], []];
      for (const cell of line) {
        // Use the header anchors, independent of the order of drawing commands.
        const column = columns.findLastIndex((h) => cell.x >= h.x - 4);
        if (column < 0) reject();
        fields[column].push(cell.text);
      }
      const [date, description, debit, credit] = fields.map((parts) =>
        parts.join(" "),
      );
      stated.push(...markers(debit), ...markers(credit));
      const direction =
        !!debit === !!credit ? null : debit ? "debit" : "credit";
      drafts.push({
        page: index + 1,
        ordinal: ++ordinal,
        date,
        description,
        direction,
        amount: debit || credit,
        foreign: markers(description),
      });
      if (drafts.length > 500) reject("too-many-rows");
    }
    if (!columns || !ordinal) reject();
  }
  return { drafts, stated };
}

// The first amount on the paid-total line and the currency written with it.
const amountToken =
  /^((?:[$€£¥₹]|[A-Z]{3}(?![A-Za-z]))[  ]?)?(\d(?:[\d.,   ]*\d)?)([  ]?(?:[$€£¥₹]|[A-Z]{3}(?![A-Za-z])))?/;

function receipt(pages: Cell[][][]): Layout {
  if (pages.length !== 1) reject();
  const labels = pages[0].map(join);
  if (labels.some((s) => /^date description debit credit$/i.test(s))) reject();
  const dates: string[] = [],
    totals: string[] = [],
    stated: string[] = [],
    foreign: string[] = [];
  const summary = /^(?:subtotal|tax|vat|change)\b/i;
  const endsWithAmount = /\d(?:[.,]\d{1,2})?(?:[  ]?(?:[$€£¥₹]|[A-Z]{3}))?$/;
  for (const text of labels) {
    const date =
      /^(?:date[: ]+)?(\d{4}-\d\d-\d\d|\d\d\/\d\d\/\d{4}|\d\d\.\d\d\.\d{4})$/i.exec(
        text,
      );
    if (date) dates.push(date[1]);
    const paid =
      /^(?:total paid|amount paid|grand total|total)(?:[: ]+|$)(.*)$/i.exec(
        text,
      );
    if (paid) {
      const rest = paid[1].trim();
      const token = amountToken.exec(rest);
      const remainder = token ? rest.slice(token[0].length) : rest;
      // A second amount in another currency flags the row. Anything else
      // after the amount makes the total unreadable, as before spec 003.
      const others = markers(remainder);
      if (token && others.length) {
        foreign.push(...others);
        stated.push(...markers((token[1] ?? "") + (token[3] ?? "")));
        totals.push(token[0].trim());
      } else {
        stated.push(...markers(rest));
        totals.push(rest);
      }
    } else if (
      !date &&
      !summary.test(text) &&
      !/\breceipt\b/i.test(text) &&
      endsWithAmount.test(text)
    ) {
      // Item lines never state the document currency.
      foreign.push(...markers(text));
    } else stated.push(...markers(text));
  }
  if (!totals.length && !labels.some((text) => /\breceipt\b/i.test(text)))
    reject();
  const merchant = labels.find(
    (s) =>
      !/\breceipt\b/i.test(s) &&
      !markers(s).length &&
      !/^(?:date\b|\d|subtotal|tax|vat|total|amount paid|grand total|change)/i.test(
        s,
      ) &&
      !endsWithAmount.test(s),
  );
  return {
    drafts: [
      {
        page: 1,
        ordinal: 1,
        date: dates.length === 1 ? dates[0] : "",
        description: merchant ?? "",
        direction: "debit",
        amount: totals.length === 1 ? totals[0] : "",
        foreign,
      },
    ],
    stated,
  };
}

// Exactly one stated currency, equal to the household's, or the whole
// document is rejected before preview.
function documentCurrency(stated: string[], household: Currency) {
  const found = [...new Set(stated)];
  if (!found.length) reject("missing-currency");
  if (found.length > 1) reject("mixed-currency");
  if (found[0] !== household)
    reject("currency-mismatch", { document: found[0] });
  return household;
}

export function parsePdfLayout({
  kind,
  today,
  pages,
  currency,
}: {
  kind: DocumentKind;
  today: string;
  pages: Cell[][];
  currency: Currency;
}): Proposal[] {
  if (!pages.length || pages.some((page) => !page.length)) reject();
  const grid = pages.map(lines);
  const { drafts, stated } =
    kind === "statement" ? statement(grid) : receipt(grid);
  documentCurrency(stated, currency);
  const read = currency === "USD" ? readUsd : readEur;
  const readings = drafts.map((draft) => read(draft.amount));
  // One amount style per document. Both styles present: flag every amount.
  const mixed =
    readings.some((r) => r.style === "comma") &&
    readings.some((r) => r.style === "dot");
  return drafts.map((draft, i) =>
    proposal(
      draft.page,
      draft.ordinal,
      today,
      parseDate(draft.date, currency),
      draft.description,
      draft.direction,
      mixed ? { cents: null, check: true } : readings[i],
      draft.foreign.some((code) => code !== currency),
    ),
  );
}
