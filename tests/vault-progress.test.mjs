import assert from "node:assert/strict";
import { test } from "node:test";
import { vaultProgress } from "../src/lib/cash-flow/vaults.ts";

// 003 T014: every row of the data-model progress table, today April 20.
const today = "2024-04-20";

test("progress table rows", () => {
  const rows = [
    ["30000", "120000", "2024-07-31", 25, "90000", "30000"],
    ["15000", "80000", null, 18, "65000", null],
    ["500000", "1200000", null, 41, "700000", null],
    ["20000", "120000", "2024-07-31", 16, "100000", "33334"],
    ["120000", "120000", "2024-07-31", 100, "0", "0"],
  ];
  for (const [holding, target, on, percent, still, suggested] of rows) {
    const p = vaultProgress(holding, target, on, today);
    assert.equal(p.percent, percent, `${holding}/${target}`);
    assert.equal(p.stillToSaveCents, still);
    assert.equal(p.suggestedMonthlyCents, suggested);
  }
});

test("reached, over 100%, current month, passed and next-year targets", () => {
  const over = vaultProgress("130000", "120000", null, today);
  assert.deepEqual(over, {
    percent: 108,
    stillToSaveCents: "0",
    suggestedMonthlyCents: null,
    reached: true,
    targetPassed: false,
  });
  // A target later this month spreads the remainder over one month.
  assert.equal(
    vaultProgress("0", "50000", "2024-04-30", today).suggestedMonthlyCents,
    "50000",
  );
  assert.equal(
    vaultProgress("0", "50000", "2024-04-20", today).suggestedMonthlyCents,
    "50000",
  );
  const passed = vaultProgress("10000", "50000", "2024-04-19", today);
  assert.equal(passed.targetPassed, true);
  assert.equal(passed.suggestedMonthlyCents, null);
  // December to the following March counts January, February and March.
  assert.equal(
    vaultProgress("0", "100000", "2025-03-01", "2024-12-31")
      .suggestedMonthlyCents,
    "33334",
  );
  assert.equal(vaultProgress("0", "1", null, today).percent, 0);
  assert.throws(() => vaultProgress("0", "0", null, today), RangeError);
});

test("exact cents beyond Number precision", () => {
  const p = vaultProgress("999999999", "999999999", null, today);
  assert.equal(p.percent, 100);
  assert.equal(p.stillToSaveCents, "0");
});
