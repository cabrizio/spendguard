import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseCashAmount,
  parseWireCents,
  isPostedDate,
  isExpectationMonth,
} from "../src/lib/cash-flow/input.ts";

test("validate original decimal amounts before converting to exact cents", () => {
  for (const kind of ["opening", "payment", "expectation"]) {
    for (const input of [
      null,
      1,
      [],
      "",
      " 2",
      "+2",
      "1e3",
      "1,000",
      "1.",
      ".50",
      "1.000",
      "0.009",
      "10000000",
    ])
      assert.equal(parseCashAmount(input, kind), null);
    assert.equal(parseCashAmount("9999999.99", kind), 999999999);
    assert.equal(parseCashAmount("1.1", kind), 110);
    assert.equal(parseCashAmount("0.01", kind), 1);
    assert.equal(parseCashAmount("0.00", kind), kind === "payment" ? null : 0);
    assert.equal(
      parseCashAmount("-9999999.99", kind),
      kind === "opening" ? -999999999 : null,
    );
    assert.equal(parseCashAmount("-0", kind), kind === "opening" ? 0 : null);
  }
  assert.equal(parseCashAmount("-0.01", "opening"), -1);
  assert.equal(parseCashAmount("-10000000", "opening"), null);
});

test("wire cents must be bounded canonical integer strings", () => {
  for (const kind of ["opening", "payment", "expectation"]) {
    for (const input of [
      0,
      null,
      ["5"],
      "1.0",
      "+1",
      "01",
      "-0",
      " 1",
      "1e3",
      "1000000000",
      "-1000000000",
    ])
      assert.equal(parseWireCents(input, kind), null);
    assert.equal(parseWireCents("999999999", kind), 999999999);
    assert.equal(parseWireCents("-1", kind), kind === "opening" ? -1 : null);
    assert.equal(parseWireCents("0", kind), kind === "payment" ? null : 0);
  }
});

test("posted dates stop at household today, expectations may be in future months", () => {
  const today = "2024-02-29";
  for (const value of [
    null,
    "2024-03-01",
    "2023-02-29",
    "2024-02-30",
    "0000-01-01",
    "2024-2-1",
    "infinity",
  ])
    assert.equal(isPostedDate(value, today), false);
  assert.equal(isPostedDate(today, today), true);
  assert.equal(isPostedDate("2024-02-28", today), true);
  assert.equal(isPostedDate(today, "invalid"), false);
  assert.equal(isExpectationMonth("2024-03"), true);
  for (const value of ["0000-01", "2024-13", "2024-01-01", "2024-1", 1])
    assert.equal(isExpectationMonth(value), false);
});
