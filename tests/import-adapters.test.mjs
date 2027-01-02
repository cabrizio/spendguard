import assert from "node:assert/strict";
import { test } from "node:test";
import { matchImport, confirmImport } from "./cash-adapters.mjs";
import { candidate, confirmCommand, selection } from "./import-fixtures.mjs";

const household = crypto.randomUUID();
const stamp = { today: "2024-04-30", revision: "9007199254740993" };
const command = confirmCommand(stamp, [selection()], 2);
// The RPC payload is the command without the review currency.
const payload = { ...command };
delete payload.currency;
const query = { candidates: command.rows.map(candidate) };
const preview = {
  ...stamp,
  openingDate: null,
  results: [{ rowId: query.candidates[0].rowId, status: "clear" }],
};
const receipt = { requestId: command.requestId, saved: 1, skipped: 1 };

// The household row the confirm route reads before confirm_import.
function households(currency = "USD", reads = []) {
  return (table) => {
    assert.equal(table, "households");
    const query = {
      select: (columns) => (assert.equal(columns, "currency"), query),
      eq: (column, value) => (reads.push([column, value]), query),
      maybeSingle: async () =>
        currency && typeof currency === "object"
          ? currency
          : { data: currency ? { currency } : null, error: null },
    };
    return query;
  };
}

for (const [run, name, input, field, expected, wrong, sent = input] of [
  [
    matchImport,
    "import_matches",
    query,
    "query",
    preview,
    [
      { results: [] },
      { results: [{ rowId: crypto.randomUUID(), status: "clear" }] },
      { openingDate: "2024-05-01" },
      { revision: 42 },
      { results: [{ ...preview.results[0], sourceToken: "private" }] },
    ],
  ],
  [
    confirmImport,
    "confirm_import",
    command,
    "command",
    receipt,
    [
      { saved: 2, skipped: 0 },
      { skipped: 0 },
      { requestId: crypto.randomUUID() },
    ],
    payload,
  ],
]) {
  test(
    name +
      " validates inputs, binds responses to the request and suppresses unexpected data",
    async () => {
      let count = 0;
      let data = expected;
      const client = {
        from: households(),
        rpc: async (rpc, args) => {
          count++;
          assert.equal(rpc, name);
          assert.deepEqual(args, { target: household, [field]: sent });
          return { data, error: null };
        },
      };
      const context = { client, household, input };
      assert.equal(
        (await run({ ...context, input: { ...input, fileName: "private" } }))
          .error.code,
        "PT400",
      );
      assert.equal(count, 0);
      assert.deepEqual(await run(context), { data: expected, error: null });
      assert.equal(count, 1);
      for (const patch of [...wrong, { rawText: "private" }]) {
        data = { ...expected, ...patch };
        assert.deepEqual(await run(context), {
          data: null,
          error: { code: "PT503" },
        });
      }
      assert.equal(count, wrong.length + 2);
      client.rpc = async () => ({
        data: null,
        error: { code: "PT409", message: "private" },
      });
      assert.deepEqual(await run(context), {
        data: null,
        error: { code: "PT409" },
      });
    },
  );
}

test("confirm_import requires the review currency and never sends it to the RPC", async () => {
  const calls = [];
  const reads = [];
  const client = {
    from: households("USD", reads),
    rpc: async (rpc, args) => {
      calls.push(args);
      return { data: receipt, error: null };
    },
  };
  const run = (input) => confirmImport({ client, household, input });
  for (const currency of [undefined, "GBP", "usd", "", null]) {
    const input = { ...command, currency };
    if (currency === undefined) delete input.currency;
    assert.deepEqual(await run(input), {
      data: null,
      error: { code: "PT400" },
    });
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(await run(command), { data: receipt, error: null });
  assert.deepEqual(reads, [["id", household]]);
  assert.deepEqual(calls, [{ target: household, command: payload }]);
  assert.ok(!("currency" in calls[0].command));
});

test("a review in another currency is refused before confirm_import", async () => {
  let called = false;
  const rpc = async () => ((called = true), { data: receipt, error: null });
  const currency = { code: "PT409", body: { code: "currency" } };
  for (const [home, error] of [
    ["EUR", currency],
    [null, { code: "42501" }],
    [
      { data: null, error: { code: "PGRST301", message: "private" } },
      { code: "PGRST301" },
    ],
    [{ data: { currency: "GBP" }, error: null }, currency],
  ]) {
    const client = { from: households(home), rpc };
    assert.deepEqual(
      await confirmImport({ client, household, input: command }),
      { data: null, error },
    );
  }
  // A EUR review confirms in a EUR household.
  const client = { from: households("EUR"), rpc };
  const eur = { ...command, currency: "EUR" };
  assert.deepEqual(await confirmImport({ client, household, input: eur }), {
    data: receipt,
    error: null,
  });
  assert.ok(called);
});
