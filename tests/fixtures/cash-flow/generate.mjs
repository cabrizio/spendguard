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

// Only fixed printable ASCII literals, plus the two WinAnsi glyphs EUR
// documents need: the euro sign (byte 0x80) and a no-break space (0xA0).
// Deliberately paint the money columns before the description so text stream
// order cannot imply direction.
const winAnsi = { "\u20ac": "\x80", "\u00a0": "\xa0" };
function text(x, y, value) {
  if (!value) return "";
  if (/[^ -~\u20ac\u00a0]|[()\\]/.test(value))
    throw new Error("Unsupported fixture text");
  const encoded = value.replace(/[\u20ac\u00a0]/g, (c) => winAnsi[c]);
  return `BT /F1 11 Tf ${x} ${y} Td (${encoded}) Tj ET\n`;
}

function statement(
  rows,
  {
    labels = headers,
    currency = "USD",
    title = "Synthetic bank statement - " + currency,
    perPage = 28,
    balances = false,
    opening = "500.00",
    closing = "2,434.95",
  } = {},
) {
  const pages = [];
  for (let start = 0; start < rows.length; start += perPage) {
    const grid = [labels, ...rows.slice(start, start + perPage)];
    let content = text(36, 760, title);
    if (balances)
      content += text(36, 740, "Opening balance") + text(486, 740, opening);
    for (const [i, row] of grid.entries()) {
      for (const j of [3, 2, 0, 1])
        content += text(columns[j], 718 - 22 * i, row[j]);
    }
    if (balances)
      content += text(36, 50, "Closing balance") + text(486, 50, closing);
    pages.push(content);
  }
  return pages;
}

function receipt({
  date = market[0],
  paid = market[2],
  second = "",
  currency = "USD",
  lines = [
    ["Produce", "15.00"],
    ["Bread", "8.00"],
    ["Subtotal", "23.00"],
    ["Tax", "2.05"],
  ],
  change = "4.95",
} = {}) {
  return [
    text(36, 760, "Synthetic receipt - " + currency) +
      text(36, 740, market[1]) +
      text(36, 718, date) +
      [
        ...lines,
        ["Total paid", paid],
        ["Change", change],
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

// Spec 003 EUR documents: English layout, European amounts and dates.
const euro = (amount) => amount + "\u00a0\u20ac";
const eurMarket = ["01.04.2024", "Market", "25,05"];
const eurPayroll = ["05.04.2024", "Payroll", "", "2.000,00"];
const eurBus = ["10.04.2024", "Bus", "40,00"];
const eurFreelance = ["08.04.2024", "Freelance", "", "150,00"];
const eurTransfer = ["17.04.2024", "Account transfer", "50,00"];
const eurRefund = ["18.04.2024", "Refund", "", "12,00"];
const eur = { currency: "EUR" };
const eurReceipt = {
  ...eur,
  date: "01.04.2024",
  paid: euro("25,05"),
  lines: [
    ["Produce", euro("15,00")],
    ["Bread", euro("8,00")],
    ["Subtotal", euro("23,00")],
    ["VAT", euro("2,05")],
  ],
  change: euro("4,95"),
};
function eurPurchases(count) {
  return Array.from({ length: count }, (_, i) => [
    "12.04.2024",
    "Purchase " + (i + 1),
    i + 1 + ",00",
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
  // EUR documents that a USD household must reject (named foreign-* in 002).
  "eur-in-usd-statement": () => statement([bus], { currency: "EUR" }),
  "eur-in-usd-receipt": () => receipt({ currency: "EUR" }),
  "eur-statement": () =>
    statement([eurMarket, eurPayroll, eurBus], {
      ...eur,
      perPage: 2,
      balances: true,
      opening: "500,00",
      closing: "2.434,95",
    }),
  "eur-receipt": () => receipt(eurReceipt),
  "eur-foreign-payment": () =>
    statement(
      [
        eurMarket,
        ["11.04.2024", "Card payment New York USD 10.00, rate 1.08", "9,26"],
        eurBus,
      ],
      eur,
    ),
  "eur-foreign-receipt": () =>
    receipt({ ...eurReceipt, paid: euro("25,05") + " / USD 27.10" }),
  "eur-mixed-currency": () =>
    statement([eurMarket, ["11.04.2024", "Shop", "$10.00"]], eur),
  "eur-unlabeled": () =>
    statement([eurMarket, eurBus], { title: "Synthetic bank statement" }),
  "eur-local-headers": () =>
    statement([eurMarket], {
      ...eur,
      labels: ["Datum", "Buchungstext", "Soll", "Haben"],
    }),
  "eur-amount-styles": () =>
    statement(
      [
        ["02.04.2024", "Grouped dot", "1.234,56"],
        ["02.04.2024", "Grouped space", "1 234,56"],
        ["02.04.2024", "Grouped no-break space", "1\u00a0234,56"],
        ["02.04.2024", "Plain", "1234,56"],
        ["02.04.2024", "Sign after", euro("25,05")],
        ["02.04.2024", "Sign before", "\u20ac25,05"],
        ["02.04.2024", "Code before", "EUR 25,05"],
        ["02.04.2024", "Code after", "25,05 EUR"],
        ["02.04.2024", "No decimals dot", "1.234"],
        ["02.04.2024", "No decimals comma", "1,234"],
        ["02.04.2024", "Too precise", "1.234,567"],
      ],
      eur,
    ),
  "eur-dot-style": () =>
    statement(
      [
        ["02.04.2024", "Grouped comma", "1,234.56"],
        ["02.04.2024", "Cents", "25.05"],
      ],
      eur,
    ),
  "eur-mixed-style": () =>
    statement(
      [
        ["02.04.2024", "Comma decimals", "25,05"],
        ["02.04.2024", "Dot decimals", "1,234.56"],
      ],
      eur,
    ),
  "eur-dates": () =>
    statement(
      [
        ["2024-04-01", "ISO", "1,00"],
        ["01.04.2024", "Dotted", "1,00"],
        ["13/04/2024", "Day first", "1,00"],
        ["04/13/2024", "Month first", "1,00"],
        ["04/05/2024", "Ambiguous", "1,00"],
      ],
      eur,
    ),
  // SC-003: 16 eligible new rows, Market and Bus as saved matches and two
  // unsupported rows.
  "eur-rows-20": () =>
    statement(
      [
        eurMarket,
        eurPayroll,
        eurFreelance,
        eurBus,
        ...eurPurchases(14),
        eurTransfer,
        eurRefund,
      ],
      eur,
    ),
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
function pdf(
  pages,
  { image = false, encrypted, padding = 0, winAnsi = false } = {},
) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => 4 + 2 * i + " 0 R").join(" ")}] >>`,
    image
      ? stream(
          "\xff\x81\xbd\xa5\xbd\x81\x99\xff",
          "/Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 1 ",
        )
      : // Only documents that draw a WinAnsi glyph declare the encoding, so
        // every ASCII-only fixture keeps its exact bytes.
        `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica${winAnsi ? " /Encoding /WinAnsiEncoding" : ""} >>`,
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
  if (Object.hasOwn(documents, name)) {
    const pages = documents[name]();
    return pdf(pages, {
      winAnsi: pages.some((page) => /[\x80\xa0]/.test(page)),
    });
  }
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
