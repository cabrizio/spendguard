import test from "node:test";
import assert from "node:assert/strict";
import {
  parseExpense,
  summarize,
  spendingStatus,
  parseLimit,
  adjacentMonth,
  isMonth,
  isPurchaseDate,
  householdToday,
  money,
} from "../src/lib/budget.ts";

test("exact cents with optional decimal places", () => {
  assert.equal(parseExpense("0.29"), 29);
  assert.equal(parseExpense("12.1"), 1210);
  assert.equal(parseExpense("9999999.99"), 999999999);
  for (const value of ["", "-1", "0.00", "1.234", "1e2", "10000000"]) {
    assert.equal(parseExpense(value), null);
  }
});
test("empty, exact and over-budget balances", () => {
  const { planned, remaining } = summarize([]);
  assert.equal(remaining, 400000);
  assert.equal(summarize([{ cents: planned }]).remaining, 0);
  assert.equal(summarize([{ cents: planned }, { cents: 29 }]).remaining, -29);
});

test("USD limits accept zero and preserve cents without rounding", () => {
  for (const [amount, expected] of [
    ["0", 0],
    ["0.00", 0],
    ["0.01", 1],
    ["600", 60000],
    ["120.1", 12010],
    ["9999999.99", 999999999],
  ]) {
    assert.equal(parseLimit(amount), expected);
  }
  for (const amount of [
    "",
    " ",
    "-1",
    "1.234",
    "10000000",
    "1e2",
    "1.",
    "12,34",
    "NaN",
    "Infinity",
  ]) {
    assert.equal(parseLimit(amount), null);
  }
});

test("calendar months use exact year-month keys and cross year boundaries", () => {
  assert.equal(adjacentMonth("2026-01", -1), "2025-12");
  assert.equal(adjacentMonth("2026-12", 1), "2027-01");
  assert.equal(adjacentMonth("2024-02", 1), "2024-03");
  assert.equal(isMonth("2026-04"), true);
  for (const month of [
    "0000-01",
    "2026-13",
    "2026-00",
    "2026-1",
    "2026-02-01",
    "",
    ["2026-04"],
    null,
  ]) {
    assert.equal(isMonth(month), false);
  }
});

test("purchase dates use the household calendar and reject rollover", () => {
  const now = new Date("2024-02-29T11:30:00Z");
  assert.equal(householdToday("Pacific/Kiritimati", now), "2024-03-01");
  assert.equal(householdToday("America/New_York", now), "2024-02-29");
  assert.equal(isPurchaseDate("2024-02-29"), true);
  for (const date of [
    "2024-02-30",
    "2023-02-29",
    "2024-13-01",
    "0000-01-01",
    "today",
    null,
  ])
    assert.equal(isPurchaseDate(date), false);
});

test("signed monthly balances preserve exact cents", () => {
  assert.equal(money("0"), "$0.00");
  assert.equal(money("-1"), "-$0.01");
  assert.equal(money("67495"), "$674.95");
  assert.equal(money("-9007199254740993"), "-$90,071,992,547,409.93");
});

test("spending feedback keeps exact overruns and bounds only the meter", () => {
  assert.deepEqual(spendingStatus(60000n, 61000n, "USD"), {
    label: "$10 over",
    over: true,
    percent: 100,
  });
  assert.equal(spendingStatus(70000n, 61000n, "USD").label, "$90 left");
  assert.equal(spendingStatus(70000n, 71000n, "USD").label, "$10 over");
  assert.equal(spendingStatus(70000n, 70000n, "USD").label, "At limit");
  assert.equal(spendingStatus(100n, 29n, "USD").percent, 29);
  assert.deepEqual(spendingStatus(0n, 0n, "USD"), {
    label: "At limit",
    over: false,
    percent: 0,
  });
  assert.deepEqual(spendingStatus(0n, 1n, "USD"), {
    label: "$0.01 over",
    over: true,
    percent: 100,
  });
  assert.equal(
    spendingStatus(0n, 9007199254740993n, "USD").label,
    "$90,071,992,547,409.93 over",
  );
});

test("EUR spending feedback drops zero cents like USD and keeps the euro sign attached", () => {
  const nbsp = "\u00a0";
  assert.equal(
    spendingStatus(70000n, 0n, "EUR").label,
    "700" + nbsp + "€ left",
  );
  assert.equal(
    spendingStatus(70000n, 6505n, "EUR").label,
    "634,95" + nbsp + "€ left",
  );
  assert.equal(
    spendingStatus(70000n, 71000n, "EUR").label,
    "10" + nbsp + "€ over",
  );
  assert.equal(
    spendingStatus(100000000n, 0n, "EUR").label,
    "1.000.000" + nbsp + "€ left",
  );
  assert.equal(spendingStatus(70000n, 70000n, "EUR").label, "At limit");
});
