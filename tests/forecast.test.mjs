import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mock, test } from "node:test";

// T039 specifies the pure T044 forecast before it exists. Each case reports
// TODO until src/lib/cash-flow/forecast.ts is added. FORECAST_STRICT=1 fails
// on the missing module instead.
//
// Contract (data-model.md#forecast, FR-010–FR-012):
//   forecastNextMonth({
//     today,                   household local "YYYY-MM-DD", never the clock
//     historyStart,            earliest opening, expense or income date, or null
//     cashCents,               account total today, may be negative
//     monthlyExpensesCents,    { "YYYY-MM": confirmed expense cents }, absent = $0
//     current: { expectedSalaryCents, salaryCents, expensesCents },
//     nextExpectedSalaryCents, null when unset, "0" is a saved estimate
//   })
// All amounts are canonical integer cent strings and stay strings in the
// output. Each of the six outputs is { cents, missing }: an amount with no
// reasons, or null with reasons in the fixed order history, currentSalary,
// nextSalary.
const calculation = new URL("../src/lib/cash-flow/forecast.ts", import.meta.url);

function forecastTest(name, check) {
  test(name, async (t) => {
    if (!existsSync(calculation) && process.env.FORECAST_STRICT !== "1") {
      t.todo("Awaiting the T044 forecast calculation");
      return;
    }
    const { forecastNextMonth } = await import(calculation);
    // Inputs are frozen so a mutation of actuals or history throws.
    await check((input) => forecastNextMonth(freeze(input)));
  });
}

function freeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

const ok = (cents) => ({ cents, missing: [] });
const gap = (...missing) => ({ cents: null, missing });
const outputs = (result) => ({
  spending: result.spending,
  net: result.net,
  salaryDue: result.salaryDue,
  spendingLeft: result.spendingLeft,
  opening: result.opening,
  closing: result.closing,
});

// Story 1 April with history from January 1 and the Story 3 spending months.
// April so far: $500.00 opening, Market $25.05, Salary $2,000.00, Extra
// $150.00 and Bus $40.00. Cash $2,584.95, April spending $65.05.
function april(overrides = {}) {
  const { current, monthlyExpensesCents, ...rest } = overrides;
  return {
    today: "2026-04-20",
    historyStart: "2026-01-01",
    cashCents: "258495",
    monthlyExpensesCents: {
      "2026-01": "120000",
      "2026-02": "150000",
      "2026-03": "180000",
      ...monthlyExpensesCents,
    },
    current: {
      expectedSalaryCents: "200000",
      salaryCents: "200000",
      expensesCents: "6505",
      ...current,
    },
    nextExpectedSalaryCents: "200000",
    ...rest,
  };
}

forecastTest(
  "US3 1: average the three complete months before April for May",
  (forecast) => {
    const result = forecast(
      april({
        // Neither the partial current month nor an older month may enter.
        monthlyExpensesCents: { "2025-12": "999900", "2026-04": "6505" },
      }),
    );
    assert.deepEqual(result.current, {
      month: "2026-04",
      start: "2026-04-01",
      end: "2026-04-30",
    });
    assert.deepEqual(result.target, {
      month: "2026-05",
      start: "2026-05-01",
      end: "2026-05-31",
    });
    assert.deepEqual(result.sources, [
      {
        month: "2026-01",
        start: "2026-01-01",
        end: "2026-01-31",
        complete: true,
        cents: "120000",
      },
      {
        month: "2026-02",
        start: "2026-02-01",
        end: "2026-02-28",
        complete: true,
        cents: "150000",
      },
      {
        month: "2026-03",
        start: "2026-03-01",
        end: "2026-03-31",
        complete: true,
        cents: "180000",
      },
    ]);
    assert.deepEqual(result.spending, ok("150000"));
    assert.deepEqual(result.net, ok("50000"));
  },
);

forecastTest(
  "US3 2: project April's remaining spending, May opening and May 31 cash",
  (forecast) => {
    // Extra income is already in cash and is not salary received.
    assert.deepEqual(outputs(forecast(april())), {
      spending: ok("150000"),
      net: ok("50000"),
      salaryDue: ok("0"),
      spendingLeft: ok("143495"),
      opening: ok("115000"),
      closing: ok("165000"),
    });
  },
);

forecastTest(
  "US3 3: a lower May salary projects a shortfall without changing cash",
  (forecast) => {
    const input = april({ nextExpectedSalaryCents: "20000" });
    assert.deepEqual(outputs(forecast(input)), {
      spending: ok("150000"),
      net: ok("-130000"),
      salaryDue: ok("0"),
      spendingLeft: ok("143495"),
      opening: ok("115000"),
      closing: ok("-15000"),
    });
    assert.equal(input.cashCents, "258495");
  },
);

forecastTest(
  "US3 4: partial and late salary keep the opening; extra income raises it",
  (forecast) => {
    // $800.00 of salary is still due and not yet in cash.
    const partial = forecast(
      april({ cashCents: "178495", current: { salaryCents: "120000" } }),
    );
    assert.deepEqual(partial.salaryDue, ok("80000"));
    assert.deepEqual(partial.opening, ok("115000"));

    const paid = forecast(april());
    assert.deepEqual(paid.salaryDue, ok("0"));
    assert.deepEqual(paid.opening, ok("115000"));

    const extra = forecast(april({ cashCents: "263495" }));
    assert.deepEqual(extra.salaryDue, ok("0"));
    assert.deepEqual(extra.opening, ok("120000"));
    assert.deepEqual(extra.closing, ok("170000"));

    // Salary beyond the estimate floors at zero and is already in cash.
    const over = forecast(
      april({ cashCents: "308495", current: { salaryCents: "250000" } }),
    );
    assert.deepEqual(over.salaryDue, ok("0"));
    assert.deepEqual(over.opening, ok("165000"));
  },
);

forecastTest(
  "US3 5: incomplete history withholds the average and dependent figures",
  (forecast) => {
    const withheld = {
      spending: gap("history"),
      net: gap("history"),
      salaryDue: ok("0"),
      spendingLeft: gap("history"),
      opening: gap("history"),
      closing: gap("history"),
    };
    // Two complete months. An older month is never substituted.
    for (const historyStart of ["2026-02-01", "2026-01-02"]) {
      const result = forecast(
        april({ historyStart, monthlyExpensesCents: { "2025-12": "150000" } }),
      );
      assert.deepEqual(
        result.sources.map(({ month, complete, cents }) => ({
          month,
          complete,
          cents,
        })),
        [
          { month: "2026-01", complete: false, cents: null },
          { month: "2026-02", complete: true, cents: "150000" },
          { month: "2026-03", complete: true, cents: "180000" },
        ],
      );
      assert.deepEqual(outputs(result), withheld);
    }

    const none = forecast(april({ historyStart: null }));
    assert.deepEqual(
      none.sources.map((source) => source.complete),
      [false, false, false],
    );
    assert.deepEqual(
      none.sources.map((source) => source.cents),
      [null, null, null],
    );
    assert.deepEqual(outputs(none), withheld);
  },
);

forecastTest(
  "US3 5: distinguish a missing salary estimate from a saved zero",
  (forecast) => {
    assert.deepEqual(
      outputs(forecast(april({ nextExpectedSalaryCents: null }))),
      {
        spending: ok("150000"),
        net: gap("nextSalary"),
        salaryDue: ok("0"),
        spendingLeft: ok("143495"),
        opening: ok("115000"),
        closing: gap("nextSalary"),
      },
    );
    assert.deepEqual(
      outputs(forecast(april({ nextExpectedSalaryCents: "0" }))),
      {
        spending: ok("150000"),
        net: ok("-150000"),
        salaryDue: ok("0"),
        spendingLeft: ok("143495"),
        opening: ok("115000"),
        closing: ok("-35000"),
      },
    );

    // Net change stays available without this month's estimate.
    assert.deepEqual(
      outputs(forecast(april({ current: { expectedSalaryCents: null } }))),
      {
        spending: ok("150000"),
        net: ok("50000"),
        salaryDue: gap("currentSalary"),
        spendingLeft: ok("143495"),
        opening: gap("currentSalary"),
        closing: gap("currentSalary"),
      },
    );
    assert.deepEqual(
      outputs(
        forecast(
          april({ current: { expectedSalaryCents: "0", salaryCents: "0" } }),
        ),
      ).salaryDue,
      ok("0"),
    );

    assert.deepEqual(
      outputs(
        forecast(
          april({
            historyStart: null,
            nextExpectedSalaryCents: null,
            current: { expectedSalaryCents: null },
          }),
        ),
      ),
      {
        spending: gap("history"),
        net: gap("history", "nextSalary"),
        salaryDue: gap("currentSalary"),
        spendingLeft: gap("history"),
        opening: gap("history", "currentSalary"),
        closing: gap("history", "currentSalary", "nextSalary"),
      },
    );
  },
);

forecastTest(
  "US3 5: a fully tracked month with no expenses counts as zero",
  (forecast) => {
    for (const february of [undefined, "0"]) {
      const monthlyExpensesCents = { "2026-01": "120000", "2026-03": "180000" };
      if (february) monthlyExpensesCents["2026-02"] = february;
      const result = forecast({ ...april(), monthlyExpensesCents });
      assert.deepEqual(result.sources[1], {
        month: "2026-02",
        start: "2026-02-01",
        end: "2026-02-28",
        complete: true,
        cents: "0",
      });
      assert.deepEqual(result.spending, ok("100000"));
    }
  },
);

forecastTest(
  "US3 6: a March correction changes the average; May 1 forecasts June",
  (forecast) => {
    const corrected = forecast(
      april({ monthlyExpensesCents: { "2026-03": "183000" } }),
    );
    assert.deepEqual(corrected.spending, ok("151000"));
    assert.deepEqual(corrected.spendingLeft, ok("144495"));

    // April closed at $75.05 after the late $10.00 purchase.
    const may = forecast(
      april({
        today: "2026-05-01",
        cashCents: "257495",
        monthlyExpensesCents: { "2026-03": "183000", "2026-04": "7505" },
        current: {
          expectedSalaryCents: "200000",
          salaryCents: "0",
          expensesCents: "0",
        },
      }),
    );
    assert.deepEqual(may.target, {
      month: "2026-06",
      start: "2026-06-01",
      end: "2026-06-30",
    });
    assert.deepEqual(
      may.sources.map((source) => [source.month, source.cents]),
      [
        ["2026-02", "150000"],
        ["2026-03", "183000"],
        ["2026-04", "7505"],
      ],
    );
    // $3,405.05 / 3 = $1,135.0166… rounds once to $1,135.02.
    assert.deepEqual(outputs(may), {
      spending: ok("113502"),
      net: ok("86498"),
      salaryDue: ok("200000"),
      spendingLeft: ok("113502"),
      opening: ok("343993"),
      closing: ok("430491"),
    });
  },
);

forecastTest(
  "round the three-month total once to the nearest cent",
  (forecast) => {
    const average = (jan, feb, mar) =>
      forecast(
        april({
          monthlyExpensesCents: {
            "2026-01": jan,
            "2026-02": feb,
            "2026-03": mar,
          },
        }),
      ).spending;
    assert.deepEqual(average("150000", "150000", "150000"), ok("150000"));
    // $4,500.01 averages $1,500.00 and $4,500.02 averages $1,500.01.
    assert.deepEqual(average("150000", "150000", "150001"), ok("150000"));
    assert.deepEqual(average("150000", "150000", "150002"), ok("150001"));
    assert.deepEqual(average("0", "0", "1"), ok("0"));
    assert.deepEqual(average("0", "0", "2"), ok("1"));
    assert.deepEqual(average("0", "0", "0"), ok("0"));

    // Later figures use the rounded mean, never a second rounding step.
    const result = forecast(
      april({
        monthlyExpensesCents: {
          "2026-01": "150000",
          "2026-02": "150000",
          "2026-03": "150002",
        },
        current: { expensesCents: "1" },
        nextExpectedSalaryCents: "150001",
      }),
    );
    assert.deepEqual(result.spendingLeft, ok("150000"));
    assert.deepEqual(result.net, ok("0"));
  },
);

forecastTest(
  "overspending leaves nothing still to spend and keeps the full actual",
  (forecast) => {
    const input = april({
      cashCents: "100000",
      current: { expensesCents: "160000" },
    });
    assert.deepEqual(outputs(forecast(input)), {
      spending: ok("150000"),
      net: ok("50000"),
      salaryDue: ok("0"),
      spendingLeft: ok("0"),
      opening: ok("100000"),
      closing: ok("150000"),
    });
    assert.equal(input.current.expensesCents, "160000");
  },
);

forecastTest("negative cash carries through the projection", (forecast) => {
  assert.deepEqual(outputs(forecast(april({ cashCents: "-5000" }))), {
    spending: ok("150000"),
    net: ok("50000"),
    salaryDue: ok("0"),
    spendingLeft: ok("143495"),
    opening: ok("-148495"),
    closing: ok("-98495"),
  });
});

forecastTest(
  "large cent sums stay exact beyond Number precision",
  (forecast) => {
    const result = forecast(
      april({
        cashCents: "-9007199254740993",
        monthlyExpensesCents: {
          "2026-01": "9007199254740993",
          "2026-02": "9007199254740993",
          "2026-03": "9007199254740995",
        },
        current: {
          expectedSalaryCents: "9007199254740997",
          salaryCents: "1",
          expensesCents: "0",
        },
        nextExpectedSalaryCents: "9007199254740999",
      }),
    );
    assert.deepEqual(outputs(result), {
      spending: ok("9007199254740994"),
      net: ok("5"),
      salaryDue: ok("9007199254740996"),
      spendingLeft: ok("9007199254740994"),
      opening: ok("-9007199254740991"),
      closing: ok("-9007199254740986"),
    });
    assert.equal(result.sources[2].cents, "9007199254740995");
  },
);

forecastTest(
  "December forecasts January and the window crosses the year",
  (forecast) => {
    const december = forecast(
      april({
        today: "2026-12-31",
        historyStart: "2026-09-01",
        monthlyExpensesCents: {
          "2026-09": "90000",
          "2026-10": "100000",
          "2026-11": "110000",
          "2026-12": "500000",
        },
      }),
    );
    assert.deepEqual(december.current, {
      month: "2026-12",
      start: "2026-12-01",
      end: "2026-12-31",
    });
    assert.deepEqual(december.target, {
      month: "2027-01",
      start: "2027-01-01",
      end: "2027-01-31",
    });
    assert.deepEqual(
      december.sources.map((source) => source.month),
      ["2026-09", "2026-10", "2026-11"],
    );
    assert.deepEqual(december.spending, ok("100000"));

    const january = forecast(
      april({
        today: "2027-01-01",
        historyStart: "2026-10-01",
        monthlyExpensesCents: {
          "2026-10": "100000",
          "2026-11": "110000",
          "2026-12": "120000",
        },
      }),
    );
    assert.deepEqual(january.target, {
      month: "2027-02",
      start: "2027-02-01",
      end: "2027-02-28",
    });
    assert.deepEqual(
      january.sources.map((source) => [source.month, source.end]),
      [
        ["2026-10", "2026-10-31"],
        ["2026-11", "2026-11-30"],
        ["2026-12", "2026-12-31"],
      ],
    );
    assert.deepEqual(january.spending, ok("110000"));

    // History starting after October 1 leaves October partial.
    const late = forecast(
      april({ today: "2027-01-01", historyStart: "2026-10-02" }),
    );
    assert.deepEqual(
      late.sources.map((source) => source.complete),
      [false, true, true],
    );
    assert.deepEqual(late.spending, gap("history"));
  },
);

forecastTest(
  "February has 29 days only in Gregorian leap years",
  (forecast) => {
    const at = (today) =>
      forecast(april({ today, historyStart: "1999-01-01" }));
    assert.equal(at("2028-01-01").target.end, "2028-02-29");
    assert.equal(at("2027-01-31").target.end, "2027-02-28");
    assert.equal(at("2000-01-10").target.end, "2000-02-29");
    assert.equal(at("2100-01-10").target.end, "2100-02-28");
    assert.deepEqual(
      at("2028-03-15").sources.map((source) => [source.month, source.end]),
      [
        ["2027-12", "2027-12-31"],
        ["2028-01", "2028-01-31"],
        ["2028-02", "2028-02-29"],
      ],
    );
  },
);

forecastTest(
  "the household date input decides the window, not the clock",
  (forecast) => {
    mock.timers.enable({ apis: ["Date"], now: Date.UTC(2030, 6, 1) });
    try {
      const result = forecast(april());
      assert.equal(result.target.month, "2026-05");
      assert.deepEqual(
        result.sources.map((source) => source.month),
        ["2026-01", "2026-02", "2026-03"],
      );
    } finally {
      mock.timers.reset();
    }
  },
);

forecastTest(
  "reject malformed dates and amounts instead of coercing them",
  (forecast) => {
    const invalid = [
      { today: "2026-02-30" },
      { today: "2026-4-20" },
      { today: null },
      { historyStart: "2026-13-01" },
      { cashCents: "2584.95" },
      { cashCents: 258495 },
      { cashCents: "-0" },
      { cashCents: "01" },
      { monthlyExpensesCents: { "2026-01": "-1" } },
      { monthlyExpensesCents: { "2026-01": "1e5" } },
      { current: { expectedSalaryCents: "-1" } },
      { current: { salaryCents: "-1" } },
      { current: { expensesCents: " 6505" } },
      { nextExpectedSalaryCents: "-1" },
      { nextExpectedSalaryCents: 200000 },
    ];
    for (const overrides of invalid)
      assert.throws(
        () => forecast(april(overrides)),
        Error,
        JSON.stringify(overrides),
      );
  },
);
