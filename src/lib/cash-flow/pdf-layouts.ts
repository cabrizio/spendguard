import { isPurchaseDate, parseExpense } from "../budget.ts";

export type Cell = { x: number; y: number; text: string };
export type DocumentKind = "statement" | "receipt";
type Direction = "debit" | "credit";
function reject(code = "unsupported-layout"): never {
  throw Object.assign(new Error("Unsupported document"), { code });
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

function parseDate(value: string) {
  const us = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (us) {
    const [, month, day, year] = us;
    if (+day <= 12 && day !== month) return null;
    value = year + "-" + month + "-" + day;
  }
  return isPurchaseDate(value) ? value : null;
}
function amount(text: string) {
  if (!/^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text)) return null;
  const cents = parseExpense(text.replace(/[$,]/g, ""));
  return cents === null ? null : String(cents);
}

function proposal(
  page: number,
  ordinal: number,
  today: string,
  rawDate: string,
  description: string,
  direction: Direction | null,
  rawAmount: string,
) {
  const date = parseDate(rawDate);
  const cents = direction && amount(rawAmount);
  const issues: string[] = [];
  const unsupported = /\b(transfers?|refunds?)\b/i.test(description);
  if (unsupported) issues.push("Unsupported transfer or refund");
  if (!date) issues.push("Enter an unambiguous date");
  else if (date > today) issues.push("Future transaction");
  if (!direction) issues.push("Check debit or credit");
  if (!cents) issues.push("Enter a valid amount");
  if (!description || [...description].length > 80)
    issues.push("Check description");
  return {
    page,
    ordinal,
    date,
    description,
    direction,
    cents,
    issues,
    unsupported,
  };
}
type Proposal = ReturnType<typeof proposal>;

function statement(pages: Cell[][][], today: string) {
  const rows: Proposal[] = [];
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
      )
        continue;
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
      const direction =
        !!debit === !!credit ? null : debit ? "debit" : "credit";
      rows.push(
        proposal(
          index + 1,
          ++ordinal,
          today,
          date,
          description,
          direction,
          debit || credit,
        ),
      );
      if (rows.length > 500) reject("too-many-rows");
    }
    if (!columns || !ordinal) reject();
  }
  return rows;
}

function receipt(pages: Cell[][][], today: string) {
  if (pages.length !== 1) reject();
  const labels = pages[0].map(join);
  if (labels.some((s) => /^date description debit credit$/i.test(s))) reject();
  const dates: string[] = [],
    totals: string[] = [];
  for (const text of labels) {
    const date = /^(?:date[: ]+)?(\d{4}-\d\d-\d\d|\d\d\/\d\d\/\d{4})$/i.exec(
      text,
    );
    if (date) dates.push(date[1]);
    const paid =
      /^(?:total paid|amount paid|grand total|total)(?:[: ]+|$)(.*)$/i.exec(
        text,
      );
    if (paid) totals.push(paid[1].trim());
  }
  if (!totals.length && !labels.some((text) => /\breceipt\b/i.test(text)))
    reject();
  const merchant = labels.find(
    (s) =>
      !/\breceipt\b|\bUSD\b/i.test(s) &&
      !/^(?:date\b|\d|subtotal|tax|total|amount paid|grand total|change)/i.test(
        s,
      ) &&
      !/\d\.\d\d$/.test(s),
  );
  return [
    proposal(
      1,
      1,
      today,
      dates.length === 1 ? dates[0] : "",
      merchant ?? "",
      "debit",
      totals.length === 1 ? totals[0] : "",
    ),
  ];
}

export function parsePdfLayout({
  kind,
  today,
  pages,
}: {
  kind: DocumentKind;
  today: string;
  pages: Cell[][];
}) {
  if (!pages.length || pages.some((page) => !page.length)) reject();
  const grid = pages.map(lines);
  const text = grid.flat().map(join).join("\n");
  if (
    !/\bUSD\b|\$/.test(text) ||
    /\b(?:EUR|GBP|CAD|AUD|NZD|JPY|CHF|INR|CNY)\b|[€£¥₹]/i.test(text)
  )
    reject("unsupported-currency");
  return kind === "statement" ? statement(grid, today) : receipt(grid, today);
}
