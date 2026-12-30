// Fixed synthetic documents only. No user files, timestamps or random IDs.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const columns = [36, 160, 386, 486];
const headers = ["Date", "Description", "Debit", "Credit"];
const market = ["2024-04-01", "Market", "25.05"];
const payroll = ["2024-04-05", "Payroll", "", "2,000.00"];
const bus = ["2024-04-10", "Bus", "40.00"];
const freelance = ["2024-04-08", "Freelance", "", "150.00"];
const transfer = ["2024-04-17", "Account transfer", "50.00"];
const refund = ["2024-04-18", "Refund", "", "12.00"];
const maxBytes = 10 * 1024 * 1024;

// Only fixed printable ASCII literals. Deliberately paint the money columns
// before the description so text stream order cannot imply direction.
function text(x, y, value) {
  if (!value) return "";
  if (/[^ -~]|[()\\]/.test(value)) throw new Error("Unsupported fixture text");
  return `BT /F1 11 Tf ${x} ${y} Td (${value}) Tj ET\n`;
}

function statement(
  rows,
  { labels = headers, currency = "USD", perPage = 28, balances = false } = {},
) {
  const pages = [];
  for (let start = 0; start < rows.length; start += perPage) {
    const grid = [labels, ...rows.slice(start, start + perPage)];
    let content = text(36, 760, "Synthetic bank statement - " + currency);
    if (balances)
      content += text(36, 740, "Opening balance") + text(486, 740, "500.00");
    for (const [i, row] of grid.entries()) {
      for (const j of [3, 2, 0, 1])
        content += text(columns[j], 718 - 22 * i, row[j]);
    }
    if (balances)
      content += text(36, 50, "Closing balance") + text(486, 50, "2,434.95");
    pages.push(content);
  }
  return pages;
}

function receipt({
  date = market[0],
  paid = market[2],
  second = "",
  currency = "USD",
} = {}) {
  return [
    text(36, 760, "Synthetic receipt - " + currency) +
      text(36, 740, market[1]) +
      text(36, 718, date) +
      [
        ["Produce", "15.00"],
        ["Bread", "8.00"],
        ["Subtotal", "23.00"],
        ["Tax", "2.05"],
        ["Total paid", paid],
        ["Change", "4.95"],
        [second ? "Total paid" : "", second],
      ]
        .map(
          ([label, amount], i) =>
            text(36, 696 - 22 * i, label) + text(386, 696 - 22 * i, amount),
        )
        .join(""),
  ];
}

function purchases(count) {
  return Array.from({ length: count }, (_, i) => [
    "2024-04-12",
    "Purchase " + (i + 1),
    i + 1 + ".00",
  ]);
}

const documents = {
  statement: () =>
    statement([market, payroll, bus], { perPage: 2, balances: true }),
  receipt: () => receipt(),
  freelance: () => statement([freelance]),
  overlap: () => statement([market, bus, freelance]),
  identical: () => statement([market, market]),
  // Seed Market and Bus separately for the two saved matches in SC-002.
  "rows-20": () =>
    statement([
      market,
      payroll,
      freelance,
      bus,
      ...purchases(14),
      transfer,
      refund,
    ]),
  "ambiguous-date": () => receipt({ date: "04/05/2024" }),
  "us-date": () => receipt({ date: "04/23/2024" }),
  "ambiguous-total": () => receipt({ second: "26.05" }),
  "missing-total": () => receipt({ paid: "" }),
  "row-issues": () =>
    statement([
      ["04/05/2024", "Unclear date", "9.00"],
      ["2024-04-31", "Impossible date", "1.00"],
      ["2024-04-11", "Unreadable", "?.??"],
      ["2024-04-11", "Both columns", "3.00", "4.00"],
      ["2024-04-11", "No amount"],
      ["2024-04-11", "Too precise", "1.001"],
      ["2024-04-11", "Grouping", "12,34.56"],
      ["2024-04-11", "Zero", "0.00"],
      ["2024-04-11", "Negative", "-1.00"],
      ["2024-04-11", "Above limit", "10,000,000.00"],
      ["2024-05-01", "Future", "5.00"],
      transfer,
      refund,
      bus,
    ]),
  "missing-column": () => statement([market], { labels: headers.slice(0, 3) }),
  "unknown-layout": () =>
    statement([market], { labels: ["Posted", "Memo", "Amount", "Balance"] }),
  "foreign-statement": () => statement([bus], { currency: "EUR" }),
  "foreign-receipt": () => receipt({ currency: "EUR" }),
  "pages-50": () => statement(purchases(50), { perPage: 1 }),
  "pages-51": () => statement(purchases(51), { perPage: 1 }),
  "rows-500": () => statement(purchases(500)),
  "rows-501": () => statement(purchases(501)),
};

const protectedNames = ["locked", "encrypted-empty-password"];
export const fixtureNames = [
  ...Object.keys(documents),
  ...protectedNames,
  "image-only",
  "malformed",
  "bytes-10mib",
  "oversized",
];

function stream(data, attributes = "") {
  return `<< ${attributes}/Length ${data.length} >>\nstream\n${data}\nendstream`;
}

// Build a small classic cross-reference table. Latin-1 keeps every character
// one byte wide, even for binary streams. /Contents of page one is object 5.
function pdf(pages, { image = false, encrypted, padding = 0 } = {}) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => 4 + 2 * i + " 0 R").join(" ")}] >>`,
    image
      ? stream(
          "\xff\x81\xbd\xa5\xbd\x81\x99\xff",
          "/Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 1 ",
        )
      : "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const resource = image
    ? "/XObject << /Im1 3 0 R >>"
    : "/Font << /F1 3 0 R >>";
  for (const content of pages) {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << ${resource} >> /Contents ${objects.length + 2} 0 R >>`,
      stream(content),
    );
  }
  let security = "";
  if (encrypted) {
    objects.push(encrypted.dictionary);
    security = ` /Encrypt ${objects.length} 0 R /ID ${encrypted.id}`;
  }
  const blankLine = " ".repeat(119) + "\n";
  let file =
    "%PDF-1.6\n%\xe2\xe3\xcf\xd3\n" +
    blankLine.repeat(Math.ceil(padding / blankLine.length)).slice(0, padding);
  const xref = ["0000000000 65535 f "];
  for (const [index, obj] of objects.entries()) {
    xref.push(String(file.length).padStart(10, "0") + " 00000 n ");
    file += `${index + 1} 0 obj\n${obj}\nendobj\n`;
  }
  const start = file.length;
  file += `xref\n0 ${xref.length}\n${xref.join("\n")}\ntrailer\n<< /Size ${xref.length} /Root 1 0 R${security} >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(file, "latin1");
}

export function generatePdf(name) {
  if (Object.hasOwn(documents, name)) return pdf(documents[name]());
  if (protectedNames.includes(name)) {
    // Frozen AES-128 receipt streams from pypdf 6.21.4. Re-encrypting on
    // each run would randomize the IV and change the source document.
    const encrypted = JSON.parse(
      readFileSync(new URL("./encrypted.json", import.meta.url), "utf8"),
    )[name];
    return pdf([Buffer.from(encrypted.content, "base64").toString("latin1")], {
      encrypted,
    });
  }
  if (name === "image-only")
    return pdf(["q 160 0 0 160 40 540 cm /Im1 Do Q"], { image: true });
  if (name === "malformed")
    return Buffer.from("%PDF-1.6\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R");
  if (name === "bytes-10mib" || name === "oversized") {
    const target = maxBytes + Number(name === "oversized");
    // Only the width of startxref changes when padding before object 1.
    const base = pdf(receipt());
    const start = /startxref\n(\d+)/.exec(base.toString("latin1"))[1];
    const room = target - base.length;
    const extraDigits = String(Number(start) + room).length - start.length;
    return pdf(receipt(), { padding: room - extraDigits });
  }
  throw new RangeError("Unknown synthetic PDF fixture");
}

if (import.meta.main) {
  const directory = process.argv[2];
  if (!directory)
    throw new Error("Supply an output directory for synthetic PDFs");
  mkdirSync(directory, { recursive: true });
  for (const name of fixtureNames) {
    writeFileSync(join(directory, name + ".pdf"), generatePdf(name), {
      flag: "wx",
    });
  }
}
