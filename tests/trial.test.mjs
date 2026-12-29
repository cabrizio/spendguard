import assert from "node:assert/strict";
import test from "node:test";
import { scoreTrial } from "../scripts/score-trial.mjs";

// Synthetic boundary cases only. Never load or update the participant file here.
const success = {
  firstTime: true,
  unaided: true,
  purchaseCorrect: true,
  balanceCorrect: true,
  seconds: 59.99,
};
const cases = { P1: success, P2: success, P3: success, P4: success, P5: null };

test("four successes need a fifth observation before the trial can pass", () => {
  assert.deepEqual(scoreTrial(cases), {
    status: "pending",
    observed: 4,
    passed: 4,
  });
  assert.deepEqual(scoreTrial({ ...cases, P5: { ...success, seconds: 60 } }), {
    status: "passed",
    observed: 5,
    passed: 4,
  });
});

test("assistance, incorrect actions and slow attempts do not count", () => {
  for (const change of [
    { unaided: false },
    { purchaseCorrect: false },
    { balanceCorrect: false },
    { seconds: 60 },
  ]) {
    const miss = { ...success, ...change };
    assert.deepEqual(scoreTrial({ ...cases, P4: miss, P5: miss }), {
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
    { unaided: null },
    { name: "extra field" },
  ]) {
    assert.throws(() =>
      scoreTrial({ ...cases, P5: { ...success, ...change } }),
    );
  }
  assert.throws(() => scoreTrial({ ...cases, P6: null }));
});
