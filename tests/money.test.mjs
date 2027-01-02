import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseExpense,
  parseLimit,
  money as usdMoney,
} from "../src/lib/budget.ts";
import {
  canonicalAmount,
  currencyLabel,
  formatMoney,
  moneyHint,
  moneyInputValue,
  parseMoneyInput,
} from "../src/lib/money.ts";

// Spec 003: data-model.md#value-rules and contracts/currency.md.
const nbsp = " ";
const eur = (text) => text.replaceAll(" €", nbsp + "€");

// The USD formatter before spec 003, kept verbatim as the parity oracle.
function previousMoney(cents) {
  const value = BigInt(cents);
  const magnitude = value < 0n ? -value : value;
  const dollars = (magnitude / 100n).toLocaleString("en-US");
  return (
    (value < 0n ? "-$" : "$") +
    dollars +
    "." +
    String(magnitude % 100n).padStart(2, "0")
  );
}

test("USD output is byte-identical to the previous formatter across the range", () => {
  const values = [
    0,
    1,
    -1,
    99,
    100,
    2505,
    -2505,
    123456,
    -130000,
    99999999,
    999999999,
    -999999999,
    "1000000000000",
    "-123456789012345",
    2n ** 63n - 1n,
    -(2n ** 63n),
    BigInt(Number.MAX_SAFE_INTEGER) * 7n + 3n,
  ];
  for (let n = -100000; n <= 100000; n += 997) values.push(n);
  for (let digits = 1; digits <= 22; digits++)
    values.push("9".repeat(digits), "-1" + "0".repeat(digits));
  for (const value of values) {
    assert.equal(formatMoney(value, "USD"), previousMoney(value), `${value}`);
    assert.equal(usdMoney(value), previousMoney(value), `${value}`);
  }
});

test("EUR uses dot grouping, comma decimals and a no-break space before the euro sign", () => {
  assert.equal(formatMoney(123456, "EUR"), eur("1.234,56 €"));
  assert.equal(formatMoney(-130000, "EUR"), eur("-1.300,00 €"));
  assert.equal(formatMoney(0, "EUR"), eur("0,00 €"));
  assert.equal(formatMoney(5, "EUR"), eur("0,05 €"));
  assert.equal(formatMoney(243495, "EUR"), eur("2.434,95 €"));
  assert.equal(formatMoney(999999999, "EUR"), eur("9.999.999,99 €"));
  assert.equal(
    formatMoney(BigInt(Number.MAX_SAFE_INTEGER) * 10n, "EUR"),
    eur("900.719.925.474.099,10 €"),
  );
  assert.equal(formatMoney("-100000000000", "EUR"), eur("-1.000.000.000,00 €"));
  // The space never lets the amount wrap away from its sign.
  assert.ok(!formatMoney(123456, "EUR").includes(" "));
});

test("signed changes and whole units follow the same rules in both currencies", () => {
  const always = { sign: "always" };
  assert.equal(formatMoney(50000, "USD", always), "+$500.00");
  assert.equal(formatMoney(50000, "EUR", always), eur("+500,00 €"));
  assert.equal(formatMoney(-130000, "EUR", always), eur("-1.300,00 €"));
  assert.equal(formatMoney(0, "EUR", always), eur("0,00 €"));
  const whole = { wholeUnits: "drop-zero" };
  assert.equal(formatMoney(70000, "USD", whole), "$700");
  assert.equal(formatMoney(70000, "EUR", whole), eur("700 €"));
  assert.equal(formatMoney(63495, "EUR", whole), eur("634,95 €"));
  assert.equal(formatMoney(63495, "USD", whole), "$634.95");
  assert.equal(formatMoney(-150000, "EUR", whole), eur("-1.500 €"));
});

test("EUR input accepts comma decimals and dot thousands only", () => {
  for (const [text, cents] of [
    ["1234,56", 123456],
    ["1.234,56", 123456],
    ["25,05", 2505],
    ["25", 2500],
    ["25,5", 2550],
    ["2000,00", 200000],
    ["2.000,00", 200000],
    ["  25,05  ", 2505],
    ["9.999.999,99", 999999999],
    ["9999999,99", 999999999],
    ["25.055", 2505500],
  ])
    assert.deepEqual(parseMoneyInput(text, "EUR"), { cents }, text);
  for (const [text, error] of [
    ["25.05", "decimal-separator"],
    ["1.5", "decimal-separator"],
    ["1.234.5", "decimal-separator"],
    ["1 234,56", "format"],
    ["1 234,56", "format"],
    ["1.23,45", "format"],
    ["1,234.56", "format"],
    ["€25,05", "format"],
    ["", "format"],
    [",5", "format"],
    ["5,", "format"],
    ["abc", "format"],
    ["25,055", "precision"],
    ["0,001", "precision"],
    ["10.000.000,00", "range"],
    ["10000000", "range"],
    ["0", "range"],
    ["0,00", "range"],
    ["-5,00", "format"],
  ])
    assert.deepEqual(parseMoneyInput(text, "EUR"), { error }, text);
});

test("USD input is unchanged from specs 001 and 002", () => {
  for (const [text, cents] of [
    ["1234.56", 123456],
    ["25", 2500],
    ["25.5", 2550],
    ["9999999.99", 999999999],
  ])
    assert.deepEqual(parseMoneyInput(text, "USD"), { cents }, text);
  for (const [text, error] of [
    ["1,234.56", "format"],
    ["25,05", "format"],
    ["$25", "format"],
    ["", "format"],
    ["1.001", "precision"],
    ["10000000", "range"],
    ["0", "range"],
  ])
    assert.deepEqual(parseMoneyInput(text, "USD"), { error }, text);
});

test("USD input accepts exactly what parseLimit and parseExpense accept", () => {
  // Deterministic pseudo-random strings over the characters that matter.
  let seed = 3;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31);
  const alphabet = "0123456789.,-";
  const cases = ["0", "00", "0.0", "0.00", ".5", "5.", "1234567", "12345678"];
  for (let i = 0; i < 20000; i++) {
    let text = "";
    for (let n = next() % 12; n >= 0; n--)
      text += alphabet[next() % alphabet.length];
    cases.push(text);
  }
  for (const text of cases) {
    assert.equal(
      parseMoneyInput(text, "USD", { allowZero: true }).cents ?? null,
      parseLimit(text),
      text,
    );
    assert.equal(
      parseMoneyInput(text, "USD").cents ?? null,
      parseExpense(text),
      text,
    );
  }
});

test("zero and negative values need explicit permission", () => {
  for (const currency of ["USD", "EUR"]) {
    const zero = currency === "USD" ? "0.00" : "0,00";
    const negative = currency === "USD" ? "-1300.00" : "-1.300,00";
    assert.deepEqual(parseMoneyInput(zero, currency, { allowZero: true }), {
      cents: 0,
    });
    assert.deepEqual(
      parseMoneyInput(negative, currency, { allowNegative: true }),
      { cents: -130000 },
    );
    assert.deepEqual(
      parseMoneyInput("-0", currency, { allowNegative: true, allowZero: true }),
      { cents: 0 },
    );
    assert.deepEqual(parseMoneyInput(negative, currency), { error: "format" });
    assert.ok(
      Object.is(
        parseMoneyInput("-0", currency, {
          allowNegative: true,
          allowZero: true,
        }).cents,
        0,
      ),
    );
  }
});

test("parsed cents are always whole numbers within the per-value range", () => {
  const samples = ["0,01", "0,1", "9.999.999,99", "1.000,1", "7"];
  for (const text of samples) {
    const { cents } = parseMoneyInput(text, "EUR");
    assert.ok(Number.isSafeInteger(cents) && cents > 0 && cents <= 999999999);
  }
});

test("prefill, canonical wire form and labels", () => {
  assert.equal(moneyInputValue(2505, "EUR"), "25,05");
  assert.equal(moneyInputValue(123456, "EUR"), "1234,56");
  assert.equal(moneyInputValue(-130000, "EUR"), "-1300,00");
  assert.equal(moneyInputValue(2505, "USD"), "25.05");
  assert.equal(moneyInputValue(200000, "USD"), "2000.00");
  assert.equal(canonicalAmount(123456), "1234.56");
  assert.equal(canonicalAmount(5), "0.05");
  assert.equal(canonicalAmount(0), "0.00");
  assert.equal(canonicalAmount(-130000), "-1300.00");
  for (const currency of ["USD", "EUR"])
    for (const cents of [1, 2505, 999999999])
      assert.deepEqual(
        parseMoneyInput(moneyInputValue(cents, currency), currency),
        { cents },
      );
  assert.equal(currencyLabel("USD"), "USD");
  assert.equal(currencyLabel("EUR"), "EUR");
});

test("hints name the expected EUR format and keep the existing USD messages", () => {
  assert.equal(
    moneyHint("decimal-separator", "EUR"),
    "Use a comma for cents, e.g. 25,05.",
  );
  assert.equal(moneyHint("format", "EUR"), "Enter an amount like 1.234,56.");
  assert.equal(
    moneyHint("precision", "EUR"),
    "Use at most two decimal places.",
  );
  assert.equal(
    moneyHint("range", "EUR"),
    eur("Enter 0,01 € to 9.999.999,99 €."),
  );
  assert.equal(
    moneyHint("range", "EUR", { allowZero: true }),
    eur("Enter 0 € to 9.999.999,99 €."),
  );
  assert.equal(
    moneyHint("range", "EUR", { allowZero: true, allowNegative: true }),
    eur("Enter between -9.999.999,99 € and 9.999.999,99 €."),
  );
  for (const error of ["format", "precision", "range"]) {
    assert.equal(
      moneyHint(error, "USD"),
      "Enter $0.01 to $9,999,999.99 with at most two decimal places.",
    );
    assert.equal(
      moneyHint(error, "USD", { allowZero: true }),
      "Enter $0 to $9,999,999.99 with at most two decimal places. Use digits and a decimal point only.",
    );
    assert.equal(
      moneyHint(error, "USD", { allowZero: true, allowNegative: true }),
      "Enter between -$9,999,999.99 and $9,999,999.99 with at most two decimal places.",
    );
  }
});
