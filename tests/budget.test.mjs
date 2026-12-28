import test from "node:test";
import assert from "node:assert/strict";
import { parseExpense, summarize } from "../src/lib/budget.ts";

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
