import assert from "node:assert/strict";
import test from "node:test";
import { scoreCashTrial } from "../scripts/score-cash-trial.mjs";

// Synthetic boundary cases only. Never load or update the participant file here.
const success = {
  firstTime: true,
  unaided: true,
  salaryCorrect: true,
  cashExplained: true,
  budgetExplained: true,
  closingExplained: true,
  seconds: 180,
};
const cases = { P1: success, P2: success, P3: success, P4: success, P5: null };

test("four successes need a fifth observation before the trial can pass", () => {
  assert.deepEqual(scoreCashTrial(cases), {
    status: "pending",
    observed: 4,
    passed: 4,
  });
  const slow = { ...success, seconds: 180.01 };
  assert.deepEqual(scoreCashTrial({ ...cases, P5: slow }), {
    status: "passed",
    observed: 5,
    passed: 4,
  });
});

test("assistance, a wrong salary, a missing explanation or a slow attempt fails", () => {
  for (const change of [
    { unaided: false },
    { salaryCorrect: false },
    { cashExplained: false },
    { budgetExplained: false },
    { closingExplained: false },
    { seconds: 180.5 },
  ]) {
    const miss = { ...success, ...change };
    assert.deepEqual(scoreCashTrial({ ...cases, P4: miss, P5: miss }), {
      status: "failed",
      observed: 5,
      passed: 3,
    });
  }
});

test("reject malformed or ineligible observations", () => {
  for (const change of [
    { firstTime: false },
    { seconds: 0 },
    { seconds: "45" },
    { closingExplained: null },
    { name: "extra field" },
  ])
    assert.throws(() =>
      scoreCashTrial({ ...cases, P5: { ...success, ...change } }),
    );
  assert.throws(() => scoreCashTrial({ ...cases, P6: null }));
  assert.throws(() => scoreCashTrial(null));
});
