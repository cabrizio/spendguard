import assert from "node:assert/strict";
import { test } from "node:test";
import { matchImport, confirmImport } from "./cash-adapters.mjs";
import { candidate, confirmation, selection } from "./import-fixtures.mjs";

const household = crypto.randomUUID();
const stamp = { today: "2024-04-30", revision: "9007199254740993" };
const command = confirmation(stamp, [selection()], 2);
const query = { candidates: command.rows.map(candidate) };
const preview = {
  ...stamp,
  openingDate: null,
  results: [{ rowId: query.candidates[0].rowId, status: "clear" }],
};
const receipt = { requestId: command.requestId, saved: 1, skipped: 1 };

for (const [run, name, input, field, expected, wrong] of [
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
  ],
]) {
  test(
    name +
      " validates inputs, binds responses to the request and suppresses unexpected data",
    async () => {
      let count = 0;
      let data = expected;
      const client = {
        rpc: async (rpc, args) => {
          count++;
          assert.equal(rpc, name);
          assert.deepEqual(args, { target: household, [field]: input });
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
