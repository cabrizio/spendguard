import test from "node:test";
import assert from "node:assert/strict";
import {
  parseExpense,
  summarize,
  parseLimit,
  adjacentMonth,
  isMonth,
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
