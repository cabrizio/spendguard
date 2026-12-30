import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { candidate, confirmation, selection } from "../import-fixtures.mjs";
import { withCashFixtures } from "./cash-fixtures.mjs";
import { checked } from "./local-client.mjs";

function same(actual, expected) {
  assert.ok(isDeepStrictEqual(actual, expected), "Unexpected import result");
}

function api({ client }, target) {
  return {
    async read() {
      const query = { view: "statement", month: "2024-04" };
      return checked(await client.rpc("cash_snapshot", { target, query }));
    },
    confirm: (command) => client.rpc("confirm_import", { target, command }),
    match: (rows) =>
      client.rpc("import_matches", {
        target,
        query: { candidates: rows.map(candidate) },
      }),
  };
}

function batch() {
  return [selection("salary", "200000"), selection()];
}

function saved(result, command) {
  same(checked(result), { requestId: command.requestId, saved: 2, skipped: 0 });
}

async function verify(owner, rows) {
  const snapshot = await owner.read();
  same(
    snapshot.statement.rows.map((row) => row.id),
    rows.map((row) => row.id),
  );
  same(snapshot.cashCents, rows.length ? "197495" : "0");
  if (rows.length)
    assert.ok(
      snapshot.statement.rows.every(
        (r) => r.author === snapshot.statement.rows[0].author,
      ),
    );
  return snapshot;
}

test("concurrent household imports through independent local sessions", async (t) => {
  await withCashFixtures(async ({ maple, cedar }) => {
    await t.test(
      "two actors claiming the same sources commit one whole batch",
      async () => {
        const owner = api(maple.owner, maple.id),
          member = api(maple.member, maple.id);
        const review = await owner.read();
        const rows = batch();
        // Different request and entry IDs ensure only the source tokens overlap.
        const commands = [
          confirmation(review, rows),
          confirmation(
            review,
            rows.map((row) => ({ ...row, id: uuid() })),
          ),
        ];
        const actors = [owner, member];
        const responses = await Promise.all(
          actors.map((actor, i) => actor.confirm(commands[i])),
        );
        const winner = responses.findIndex((r) => !r.error);
        assert.ok(
          winner >= 0,
          "Expected a committed batch (" + responses[0].error?.code + ")",
        );
        const loser = 1 - winner;
        saved(responses[winner], commands[winner]);
        assert.equal(responses[loser].error?.code, "PT409");
        const after = await verify(owner, commands[winner].rows);
        assert.ok(
          after.statement.rows.every((row) =>
            winner === 0
              ? row.author === "you"
              : row.author.startsWith("member "),
          ),
        );
        same(
          checked(await member.match(rows)).results.map((r) => r.status),
          ["imported", "imported"],
        );
        saved(await actors[winner].confirm(commands[winner]), commands[winner]);
        const retry = confirmation(
          after,
          commands[loser].rows.map((row) => ({ ...row, distinct: true })),
        );
        assert.equal((await actors[loser].confirm(retry)).error?.code, "PT409");
        same(await owner.read(), after);
      },
    );

    await t.test(
      "identical concurrent retries return the same receipt and save once",
      async () => {
        const owner = api(maple.owner, maple.id);
        const before = await owner.read();
        const rows = [
          selection("extra", "15000"),
          selection("expense", "4000"),
        ];
        const command = confirmation(before, rows);
        const replies = await Promise.all([
          owner.confirm(command),
          owner.confirm(command),
        ]);
        for (const response of replies) saved(response, command);
        const after = await owner.read();
        same(
          after.statement.rows.map((row) => row.id),
          [...before.statement.rows, ...rows].map((row) => row.id),
        );
        same(BigInt(after.cashCents) - BigInt(before.cashCents), 11000n);
      },
    );

    await t.test(
      "removal serializes with the batch and blocks subsequent reads and replays",
      async () => {
        const owner = api(cedar.owner, cedar.id),
          member = api(cedar.member, cedar.id);
        const rows = batch();
        const before = await member.read();
        const command = confirmation(before, rows);
        const [write, remove] = await Promise.all([
          member.confirm(command),
          cedar.owner.client.rpc("remove_member", {
            target: cedar.id,
            member_id: cedar.member.id,
          }),
        ]);
        checked(remove);
        if (write.error) assert.equal(write.error.code, "42501");
        else saved(write, command);
        const after = await verify(owner, write.error ? [] : rows);
        if (write.error) assert.equal(after.revision, before.revision);
        const statuses = checked(await owner.match(rows)).results.map(
          (r) => r.status,
        );
        same(
          statuses,
          write.error ? ["clear", "clear"] : ["imported", "imported"],
        );
        for (const response of [
          await member.confirm(command),
          await member.match(rows),
          await member.confirm(confirmation(after, batch())),
        ]) {
          assert.equal(response.error?.code, "42501");
          assert.ok(response.data === null);
        }
        same(await owner.read(), after);
      },
    );
  });
});
