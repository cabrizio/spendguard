import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { parsePdfLayout } from "../src/lib/cash-flow/pdf-layouts.ts";
import { sourceToken } from "../src/lib/cash-flow/pdf-source.ts";
import { test } from "node:test";
import { fixtureNames, generatePdf } from "./fixtures/cash-flow/generate.mjs";

const maxBytes = 10 * 1024 * 1024;
const today = "2024-04-30";

// Inspect only the generator's fixed, uncompressed PDF syntax. Verify offsets
// and stream lengths against the actual bytes, including boundary fixtures.
function objects(bytes) {
  const pdf = bytes.toString("latin1");
  assert.ok(pdf.startsWith("%PDF-1.6"));
  const offset = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(pdf)?.[1]);
  const [xref, range, free, ...entries] = pdf.slice(offset).split("\n");
  assert.equal(xref, "xref");
  assert.equal(free, "0000000000 65535 f ");
  const count = Number(range.split(" ")[1]) - 1;
  assert.equal(entries[count], "trailer");
  const starts = entries
    .slice(0, count)
    .map((line) => Number(line.slice(0, 10)));
  return starts.map((start, i) => {
    const object = pdf.slice(start, starts[i + 1] ?? offset);
    assert.ok(
      object.startsWith(i + 1 + " 0 obj\n") && object.endsWith("endobj\n"),
    );
    if (object.includes("\nstream\n")) {
      const length = Number(/\/Length (\d+)/.exec(object)[1]);
      assert.equal(
        object.indexOf("\nendstream") - object.indexOf("\nstream\n") - 8,
        length,
      );
    }
    return object;
  });
}

// Recreate the positioned text input to the pure layout parser without
// depending on a browser or loading PDF.js in the Node test process.
function pages(name) {
  const parts = objects(generatePdf(name));
  return parts
    .filter((obj) => obj.includes("/Type /Page "))
    .map((page) => {
      const stream = parts[Number(/\/Contents (\d+) 0 R/.exec(page)[1]) - 1];
      return Array.from(
        stream.matchAll(/(\d+) (\d+) Td \(([^()]*)\) Tj/g),
        ([, x, y, text]) => ({
          x: Number(x),
          y: Number(y),
          // Decode the two WinAnsi glyphs the generator may draw.
          text: text.replaceAll("\x80", "\u20ac"),
        }),
      );
    });
}

test("every synthetic PDF is byte stable, distinct and structurally indexed except deliberate damage", () => {
  const digests = new Set();
  for (const name of fixtureNames) {
    const first = generatePdf(name);
    assert.ok(first.equals(generatePdf(name)), name);
    digests.add(hash("sha256", first));
    if (name !== "malformed") objects(first);
  }
  assert.equal(digests.size, fixtureNames.length);
  assert.throws(() => generatePdf("unknown"));
});

// SHA-256 prefixes of every fixture that existed before EUR support (003
// T001). Adding WinAnsi text must not change a single byte of them.
const frozen = {
  statement: "4d4874cfc6fd3ec6",
  receipt: "b9570d1fcc336afb",
  freelance: "68ee895975d6a132",
  overlap: "d08e58ff39b7b7c4",
  identical: "af0459c916caef57",
  "rows-20": "fc2ec63ac0b639fd",
  "ambiguous-date": "5b91153334ee7253",
  "us-date": "29f3c6693ec951a4",
  "ambiguous-total": "932e0bcd6cb5a5d0",
  "missing-total": "785686b4a7ea6392",
  "row-issues": "983931c1d5ee9fd8",
  "missing-column": "abdd3198515b2c81",
  "unknown-layout": "804a5c7202aa5ccf",
  // Renamed from foreign-statement and foreign-receipt (003 T027).
  "eur-in-usd-statement": "d17d5fc3242db36a",
  "eur-in-usd-receipt": "efd15687f1cc1823",
  "pages-50": "24fab25fff6078c4",
  "pages-51": "4ee2044ed2a82753",
  "rows-500": "ad862f932361e676",
  "rows-501": "03abc970f91c7339",
  locked: "bb4746fcde90a298",
  "encrypted-empty-password": "f44862d62e24e895",
  "image-only": "0daea8d3c535e439",
  malformed: "e890bfbd968a926d",
  "bytes-10mib": "77e6c80e28e9584a",
  oversized: "0f2405d858908d62",
};

test("every pre-EUR fixture keeps its exact bytes", () => {
  for (const [name, digest] of Object.entries(frozen))
    assert.equal(hash("sha256", generatePdf(name)).slice(0, 16), digest, name);
});

test("fixture text may draw the euro sign and a no-break space, and nothing else beyond ASCII", () => {
  for (const name of fixtureNames) {
    const bytes = generatePdf(name).toString("latin1");
    const winAnsi = bytes.includes("/Encoding /WinAnsiEncoding");
    // Only fixtures that draw a WinAnsi glyph declare the encoding.
    if (!Object.hasOwn(frozen, name) && name !== "malformed")
      assert.equal(
        winAnsi,
        /\((?:[^()]*[\x80\xa0])[^()]*\) Tj/.test(bytes),
        name,
      );
    else assert.equal(winAnsi, false, name);
  }
});

test("receipt and statement encode the same purchase and separate tax, change, headers and balances", () => {
  const [first, second] = pages("statement");
  const [receipt] = pages("receipt");
  const cell = (page, x, y) =>
    page.find((item) => item.x === x && item.y === y)?.text;
  for (const page of [first, second]) {
    assert.equal(cell(page, 36, 740), "Opening balance");
    assert.equal(cell(page, 36, 50), "Closing balance");
    assert.deepEqual(
      [36, 160, 386, 486].map((x) => cell(page, x, 718)),
      ["Date", "Description", "Debit", "Credit"],
    );
  }
  assert.equal(cell(first, 36, 696), cell(receipt, 36, 718));
  assert.equal(cell(first, 160, 696), "Market");
  assert.equal(cell(first, 160, 696), cell(receipt, 36, 740));
  assert.equal(cell(first, 386, 696), cell(receipt, 386, 608));
  assert.equal(cell(first, 386, 696), "25.05");
  assert.equal(cell(first, 486, 674), "2,000.00");
  assert.equal(cell(second, 386, 696), "40.00");
  assert.equal(cell(second, 486, 696), undefined);
  assert.deepEqual(
    [652, 630, 608, 586].map((y) => cell(receipt, 386, y)),
    ["23.00", "2.05", "25.05", "4.95"],
  );
});

test("review fixtures retain competing totals, ambiguous dates and duplicate source positions", () => {
  const values = (name, x) =>
    pages(name)
      .flat()
      .filter((cell) => cell.x === x)
      .map((cell) => cell.text);
  assert.deepEqual(values("ambiguous-total", 386).slice(-3), [
    "25.05",
    "4.95",
    "26.05",
  ]);
  assert.equal(values("ambiguous-date", 36)[2], "04/05/2024");
  assert.equal(values("us-date", 36)[2], "04/23/2024");
  assert.ok(!values("missing-total", 386).includes("25.05"));
  assert.deepEqual(values("identical", 160), [
    "Description",
    "Market",
    "Market",
  ]);
  assert.deepEqual(values("identical", 386), ["Debit", "25.05", "25.05"]);
  const batch = values("rows-20", 160).slice(1);
  assert.deepEqual(batch.slice(0, 4), [
    "Market",
    "Payroll",
    "Freelance",
    "Bus",
  ]);
  assert.deepEqual(batch.slice(-2), ["Account transfer", "Refund"]);
  assert.equal(new Set(batch).size, 20);
});

test("unsupported grids and currencies are readable text PDFs", () => {
  for (const [name, labels] of [
    ["missing-column", ["Debit", "Date", "Description"]],
    ["unknown-layout", ["Balance", "Amount", "Posted", "Memo"]],
  ]) {
    const [page] = pages(name);
    assert.deepEqual(
      page.filter((item) => item.y === 718).map((item) => item.text),
      labels,
    );
    assert.ok(page.some((item) => item.text === "Market"));
  }
  for (const name of ["eur-in-usd-receipt", "eur-in-usd-statement"]) {
    assert.ok(pages(name)[0][0].text.endsWith("EUR"));
  }
});

test("limit fixtures isolate byte, page and row boundaries without truncation", () => {
  assert.equal(generatePdf("bytes-10mib").length, maxBytes);
  assert.equal(generatePdf("oversized").length, maxBytes + 1);
  for (const count of [50, 51])
    assert.equal(pages("pages-" + count).length, count);
  for (const count of [20, 500, 501]) {
    const cells = pages("rows-" + count).flat();
    assert.equal(
      cells.filter((c) => c.x === 36 && c.text.startsWith("2024-")).length,
      count,
    );
  }
});

test("file rejection inputs exercise different failure modes", () => {
  for (const name of ["locked", "encrypted-empty-password"]) {
    assert.ok(generatePdf(name).includes("/Encrypt "));
    assert.ok(
      objects(generatePdf(name)).some((obj) =>
        obj.includes("/Filter /Standard"),
      ),
    );
  }
  const image = generatePdf("image-only");
  assert.ok(image.includes("/Subtype /Image"));
  assert.ok(!image.includes(" Tj"));
  assert.ok(generatePdf("malformed").includes("%PDF-"));
  assert.ok(!generatePdf("malformed").includes("%%EOF"));
});

test("source tokens bind the household, document and original position", async () => {
  const home = crypto.randomUUID();
  const file = await crypto.subtle.digest("SHA-256", generatePdf("identical"));
  const changed = await crypto.subtle.digest(
    "SHA-256",
    generatePdf("statement"),
  );
  const position = { page: 1, ordinal: 1 };
  const token = await sourceToken(home, file, "statement", position);
  assert.ok(/^[0-9a-f]{64}$/.test(token));
  assert.ok(
    token ===
      (await sourceToken(home.toUpperCase(), file, "statement", {
        ...position,
        cents: "800",
      })),
  );
  const others = await Promise.all([
    sourceToken(home, changed, "statement", position),
    sourceToken(crypto.randomUUID(), file, "statement", position),
    sourceToken(home, file, "statement", { page: 2, ordinal: 1 }),
    sourceToken(home, file, "statement", { page: 1, ordinal: 2 }),
    sourceToken(home, file, "receipt", position),
  ]);
  assert.equal(new Set([token, ...others]).size, 6);
});

function layoutTest(name, check) {
  test(name, () => {
    const parse = (fixture, kind = "statement", currency = "USD") =>
      parsePdfLayout({ kind, today, pages: pages(fixture), currency });
    check(parse);
  });
}

// Compare only review fields. Keep source page and original one-based row
// ordinal independent of any later corrections or classifications.
function fields(rows) {
  return rows.map(
    ({ page, ordinal, date, description, direction, cents, issues }) => [
      page,
      ordinal,
      date,
      description,
      direction,
      cents,
      issues,
    ],
  );
}
const market = [1, 1, "2024-04-01", "Market", "debit", "2505", []];

layoutTest(
  "statements use coordinates, skip repeated headers and summaries, and preserve page order",
  (parse) => {
    assert.deepEqual(fields(parse("statement")), [
      market,
      [1, 2, "2024-04-05", "Payroll", "credit", "200000", []],
      [2, 1, "2024-04-10", "Bus", "debit", "4000", []],
    ]);
    assert.deepEqual(fields(parse("freelance")), [
      [1, 1, "2024-04-08", "Freelance", "credit", "15000", []],
    ]);
  },
);

layoutTest(
  "a receipt uses its paid total once, ignoring items, subtotal, tax and change",
  (parse) => {
    assert.deepEqual(fields(parse("receipt", "receipt")), [market]);
    assert.deepEqual(fields(parse("us-date", "receipt")), [
      [1, 1, "2024-04-23", "Market", "debit", "2505", []],
    ]);
  },
);

layoutTest(
  "ambiguous receipt dates and missing or conflicting paid totals require review",
  (parse) => {
    for (const [fixture, field] of [
      ["ambiguous-date", "date"],
      ["ambiguous-total", "cents"],
      ["missing-total", "cents"],
    ]) {
      const rows = parse(fixture, "receipt");
      assert.equal(rows.length, 1);
      assert.equal(rows[0][field], null);
      assert.ok(rows[0].issues.length > 0);
      assert.equal(rows[0].description, "Market");
      assert.equal(rows[0].direction, "debit");
      if (field === "date") assert.equal(rows[0].cents, "2505");
      else assert.equal(rows[0].date, "2024-04-01");
    }
  },
);

layoutTest(
  "invalid statement fields stay visible without guessed dates, directions or rounded amounts",
  (parse) => {
    const rows = parse("row-issues");
    assert.equal(rows.length, 14);
    for (const [index, row] of rows.entries()) {
      assert.equal(row.ordinal, index + 1);
      if (index < 13) assert.ok(row.issues.length > 0);
    }
    for (const row of rows.slice(0, 2)) assert.equal(row.date, null);
    for (const row of rows.slice(2, 10)) assert.equal(row.cents, null);
    for (const row of rows.slice(3, 5)) assert.equal(row.direction, null);
    assert.deepEqual(fields(rows.slice(-1)), [
      [1, 14, "2024-04-10", "Bus", "debit", "4000", []],
    ]);
  },
);

layoutTest(
  "matching rows are preserved for review, including two distinct identical charges",
  (parse) => {
    assert.deepEqual(fields(parse("identical")), [
      market,
      [1, 2, ...market.slice(2)],
    ]);
    const overlap = fields(parse("overlap"));
    assert.equal(overlap.length, 3);
    assert.deepEqual(overlap[0], market);
    const batch = parse("rows-20");
    assert.equal(batch.length, 20);
    assert.equal(batch.filter((row) => row.issues.length === 0).length, 18);
    assert.deepEqual(fields([batch[0], batch[3]]), [
      market,
      [1, 4, "2024-04-10", "Bus", "debit", "4000", []],
    ]);
    assert.ok(batch[18].issues.length && batch[19].issues.length);
  },
);

layoutTest(
  "unrecognized grids, missing columns, wrong document types and EUR documents in a USD household are rejected",
  (parse) => {
    for (const [fixture, kind] of [
      ["missing-column", "statement"],
      ["unknown-layout", "statement"],
      ["eur-in-usd-statement", "statement"],
      ["eur-in-usd-receipt", "receipt"],
      ["statement", "receipt"],
      ["receipt", "statement"],
    ]) {
      assert.throws(() => parse(fixture, kind), {
        code: fixture.startsWith("eur")
          ? "currency-mismatch"
          : "unsupported-layout",
      });
    }
  },
);

layoutTest(
  "a full 500-row preview is supported and a 501st row rejects the entire document",
  (parse) => {
    const rows = parse("rows-500");
    assert.equal(rows.length, 500);
    assert.equal(rows.at(-1).cents, "50000");
    assert.throws(() => parse("rows-501"), { code: "too-many-rows" });
  },
);

// Spec 003 (contracts/pdf-review.md): document currency, EUR amounts and
// dates, and foreign-currency rows.
function parseIn(currency, fixture, kind = "statement") {
  return parsePdfLayout({ kind, today, pages: pages(fixture), currency });
}

// Cell-level input for cases a WinAnsi PDF cannot draw, such as U+202F.
// Each line is [[x, text], ...] from the top of the page down.
function cellPages(...pageLines) {
  return pageLines.map((lines) =>
    lines.flatMap((line, i) =>
      line.map(([x, text]) => ({ x, y: 760 - 22 * i, text })),
    ),
  );
}
const grid = [
  [36, "Date"],
  [160, "Description"],
  [386, "Debit"],
  [486, "Credit"],
];
const debitRow = (date, description, amount) => [
  [36, date],
  [160, description],
  [386, amount],
];

test("every existing USD fixture reads exactly as before and has no foreign rows", () => {
  for (const [fixture, kind] of [
    ["statement", "statement"],
    ["receipt", "receipt"],
    ["freelance", "statement"],
    ["overlap", "statement"],
    ["identical", "statement"],
    ["rows-20", "statement"],
    ["row-issues", "statement"],
    ["rows-500", "statement"],
    ["ambiguous-date", "receipt"],
    ["us-date", "receipt"],
    ["ambiguous-total", "receipt"],
    ["missing-total", "receipt"],
  ])
    for (const row of parseIn("USD", fixture, kind))
      assert.equal(row.foreign, false, fixture);
});

test("a EUR statement and receipt read in a EUR household", () => {
  assert.deepEqual(fields(parseIn("EUR", "eur-statement")), [
    market,
    [1, 2, "2024-04-05", "Payroll", "credit", "200000", []],
    [2, 1, "2024-04-10", "Bus", "debit", "4000", []],
  ]);
  assert.deepEqual(fields(parseIn("EUR", "eur-receipt", "receipt")), [market]);
  const batch = parseIn("EUR", "eur-rows-20");
  assert.equal(batch.length, 20);
  assert.equal(batch.filter((row) => row.issues.length === 0).length, 18);
  assert.ok(batch[18].unsupported && batch[19].unsupported);
});

test("documents in another currency, mixed currencies or none are rejected", () => {
  for (const [currency, fixture, kind, document] of [
    ["USD", "eur-statement", "statement", "EUR"],
    ["USD", "eur-receipt", "receipt", "EUR"],
    ["EUR", "statement", "statement", "USD"],
    ["EUR", "receipt", "receipt", "USD"],
  ])
    assert.throws(() => parseIn(currency, fixture, kind), {
      code: "currency-mismatch",
      document,
    });
  for (const currency of ["USD", "EUR"]) {
    assert.throws(() => parseIn(currency, "eur-mixed-currency"), {
      code: "mixed-currency",
    });
    assert.throws(() => parseIn(currency, "eur-unlabeled"), {
      code: "missing-currency",
    });
  }
  // Local-language headers are an unsupported layout, not a currency issue.
  assert.throws(() => parseIn("EUR", "eur-local-headers"), {
    code: "unsupported-layout",
  });
});

test("EUR amounts read in every supported style and ambiguous ones are flagged", () => {
  const rows = parseIn("EUR", "eur-amount-styles");
  assert.deepEqual(
    rows.map((row) => row.cents),
    [
      "123456",
      "123456",
      "123456",
      "123456",
      "2505",
      "2505",
      "2505",
      "2505",
      null,
      null,
      null,
    ],
  );
  for (const row of rows.slice(0, 8)) assert.deepEqual(row.issues, []);
  for (const row of rows.slice(8, 10))
    assert.deepEqual(row.issues, ["Check amount format"]);
  assert.deepEqual(rows[10].issues, ["Enter a valid amount"]);
  assert.deepEqual(
    parseIn("EUR", "eur-dot-style").map((row) => [row.cents, row.issues]),
    [
      ["123456", []],
      ["2505", []],
    ],
  );
  for (const row of parseIn("EUR", "eur-mixed-style")) {
    assert.equal(row.cents, null);
    assert.deepEqual(row.issues, ["Check amount format"]);
  }
});

test("narrow no-break space grouping reads like a normal space", () => {
  const [row] = parsePdfLayout({
    kind: "statement",
    today,
    currency: "EUR",
    pages: cellPages([
      [[36, "Statement EUR"]],
      grid,
      debitRow("02.04.2024", "Rent", "1 234,56"),
    ]),
  });
  assert.equal(row.cents, "123456");
  assert.deepEqual(row.issues, []);
});

test("dates are day-first in EUR documents and month-first in USD documents", () => {
  assert.deepEqual(
    parseIn("EUR", "eur-dates").map((row) => row.date),
    ["2024-04-01", "2024-04-01", "2024-04-13", null, null],
  );
  const usd = parsePdfLayout({
    kind: "statement",
    today,
    currency: "USD",
    pages: cellPages([
      [[36, "Statement USD"]],
      grid,
      debitRow("01.04.2024", "Dotted", "1.00"),
      debitRow("13/04/2024", "Day first", "1.00"),
      debitRow("04/13/2024", "Month first", "1.00"),
      debitRow("04/05/2024", "Ambiguous", "1.00"),
    ]),
  });
  assert.deepEqual(
    usd.map((row) => row.date),
    [null, null, "2024-04-13", null],
  );
  for (const row of usd.filter((row) => !row.date))
    assert.deepEqual(row.issues, ["Enter an unambiguous date"]);
});

test("a foreign mention flags only its row and never decides the document currency", () => {
  const rows = parseIn("EUR", "eur-foreign-payment");
  assert.deepEqual(
    rows.map((row) => [row.cents, row.foreign, row.issues]),
    [
      ["2505", false, []],
      ["926", true, ["Foreign currency transaction"]],
      ["4000", false, []],
    ],
  );
  const [receipt] = parseIn("EUR", "eur-foreign-receipt", "receipt");
  assert.equal(receipt.cents, "2505");
  assert.equal(receipt.foreign, true);
  assert.deepEqual(receipt.issues, ["Foreign currency transaction"]);
  // The same holds in a USD household for a euro card payment.
  const [usd] = parsePdfLayout({
    kind: "statement",
    today,
    currency: "USD",
    pages: cellPages([
      [[36, "Statement USD"]],
      grid,
      debitRow("2024-04-11", "Card payment Paris EUR 9.26, rate 0.93", "10.00"),
    ]),
  });
  assert.equal(usd.foreign, true);
  assert.equal(usd.cents, "1000");
});

test("EUR receipts use English labels, exclude VAT and read item currencies as foreign", () => {
  const receipt = (lines) =>
    parsePdfLayout({
      kind: "receipt",
      today,
      currency: "EUR",
      pages: cellPages(lines.map((line) => [[36, line]])),
    });
  const [plain] = receipt([
    "Synthetic receipt - EUR",
    "Market",
    "01.04.2024",
    "Subtotal 23,00 €",
    "VAT 2,05 €",
    "Amount paid €25,05",
  ]);
  assert.deepEqual(
    [plain.description, plain.date, plain.cents, plain.issues],
    ["Market", "2024-04-01", "2505", []],
  );
  const [item] = receipt([
    "Receipt",
    "Market",
    "2024-04-01",
    "Souvenir 5.00 USD",
    "Grand total 25,05 EUR",
  ]);
  assert.equal(item.foreign, true);
  assert.equal(item.cents, "2505");
  // A receipt whose only currency is on an item line states none.
  assert.throws(
    () =>
      receipt([
        "Receipt",
        "Market",
        "2024-04-01",
        "Souvenir 5,00 €",
        "Total 25,05",
      ]),
    { code: "missing-currency" },
  );
});
