import assert from "node:assert/strict";
import { test } from "node:test";
import { loadCashSnapshot, runCashCommand } from "./cash-adapters.mjs";

const uuid = () => crypto.randomUUID();
const household = uuid(),
  userId = uuid(),
  id = uuid();
const today = "2024-04-30",
  revision = "9007199254740993";
const query = { view: "statement", month: "2024-04", page: 1 };
const known = { ...query, household, pageUserId: userId, today, revision };
const wide = "-9007199254740993";
const summary = {
  household,
  today,
  revision,
  cashCents: wide,
  opening: { date: "2024-03-01", cents: "-100", assumed: false, version: 1 },
};
const expense = {
  id,
  kind: "expense",
  version: 2,
  date: today,
  payee: "Market",
  category: "Groceries",
  author: "member 01abcdef",
  canEdit: false,
  changeCents: "-5",
  runningCents: wide,
};
const statement = {
  month: query.month,
  page: 1,
  hasMore: false,
  beforeOpening: false,
  start: "2024-04-01",
  end: today,
  openingCents: "-9007199254740988",
  salaryCents: "0",
  extraCents: "0",
  incomeCents: "0",
  expensesCents: "5",
  closingCents: wide,
  rows: [expense],
};
const snapshot = { ...summary, statement };
const proposal = { date: today, cents: "-500" };
const preview = {
  today,
  revision,
  version: 1,
  currentCents: wide,
  proposedCents: "-505",
};
const payment = {
  id,
  date: today,
  cents: "1",
  kind: "salary",
  description: "Pay",
};
const ok = (data) => ({ data, error: null });
const failure = (code) => ({ data: null, error: { code } });

function context(input, reply) {
  const calls = [];
  const client = {
    async rpc(name, args) {
      calls.push({ name, args });
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
  return { client, household, userId, input, calls };
}

test("snapshots preserve wide strings, aliases, defaults and unavailable pre-opening balances", async () => {
  for (const [input, data] of [
    [{ view: "summary" }, summary],
    [
      { view: "summary" },
      {
        ...summary,
        cashCents: "0",
        opening: { assumed: true, cents: "0", date: null, version: 0 },
      },
    ],
    [{ view: "statement" }, snapshot],
    [query, snapshot],
    [
      query,
      {
        ...summary,
        opening: { ...summary.opening, date: "2024-05-01" },
        today: "2024-05-01",
        statement: {
          ...statement,
          beforeOpening: true,
          start: null,
          openingCents: null,
          closingCents: null,
          expensesCents: "0",
          rows: [],
        },
      },
    ],
  ]) {
    const ctx = context(input, ok(data));
    assert.deepEqual(await loadCashSnapshot(ctx), ok(data));
    assert.deepEqual(ctx.calls, [
      { name: "cash_snapshot", args: { target: household, query: input } },
    ]);
  }
});

test("only exact scope can yield unchanged and missing household data denies access", async () => {
  const unchanged = { unchanged: true };
  const ctx = context({ ...query, known }, ok(unchanged));
  assert.deepEqual(await loadCashSnapshot(ctx), unchanged);
  assert.deepEqual(ctx.calls[0].args.query.known, known);
  for (const patch of [
    { household: uuid() },
    { pageUserId: uuid() },
    { page: 2 },
    { month: "2024-03" },
  ]) {
    const changed = context(
      { ...query, known: { ...known, ...patch } },
      ok(snapshot),
    );
    assert.deepEqual(await loadCashSnapshot(changed), ok(snapshot));
    assert.deepEqual(changed.calls[0].args.query, query);
  }
  assert.deepEqual(
    await loadCashSnapshot(context(query, ok(unchanged))),
    failure("PT503"),
  );
  assert.deepEqual(
    await loadCashSnapshot(context({ ...query, known }, ok(null))),
    failure("42501"),
  );
});

test("unexpected data, mismatched statements and invalid selections fail closed", async () => {
  for (const data of [
    summary,
    { ...snapshot, household: uuid() },
    { ...snapshot, cashCents: 2 },
    { ...snapshot, revision: 1 },
    { ...snapshot, revision: "9223372036854775808" },
    { ...snapshot, opening: { ...summary.opening, assumed: true } },
    { ...snapshot, statement: { ...statement, page: 2 } },
    { ...snapshot, statement: { ...statement, month: "2024-03" } },
    ...[
      { author: userId },
      { created_by: userId },
      { runningCents: 20 },
      { changeCents: "1.5" },
    ].map((fields) => ({
      ...snapshot,
      statement: { ...statement, rows: [{ ...expense, ...fields }] },
    })),
  ])
    assert.deepEqual(
      await loadCashSnapshot(context(query, ok(data))),
      failure("PT503"),
    );
  for (const input of [
    { view: "summary", page: 1 },
    { ...query, page: "1" },
    { ...query, known: { ...known, today: "2024-02-31" } },
  ]) {
    const ctx = context(input, ok(snapshot));
    assert.deepEqual(await loadCashSnapshot(ctx), failure("PT400"));
    assert.deepEqual(ctx.calls, []);
  }
});

test("the five command adapters forward stable IDs, versions and exact fields", async () => {
  const requestId = uuid();
  for (const [action, name, fields, result] of [
    ["previewOpening", "preview_opening", proposal, preview],
    [
      "setOpening",
      "set_opening",
      { ...proposal, today, revision, requestId, expectedVersion: 1 },
      { key: household, requestId, version: 2 },
    ],
    [
      "createIncome",
      "create_income",
      { ...payment, requestId },
      { key: id, requestId, version: 1 },
    ],
    [
      "updateIncome",
      "update_income",
      { ...payment, requestId, expectedVersion: 1 },
      { key: id, requestId, version: 2 },
    ],
    [
      "deleteIncome",
      "delete_income",
      { id, requestId, expectedVersion: 2 },
      { key: id, requestId, version: null },
    ],
  ]) {
    const ctx = context({ action, ...fields }, ok(result));
    assert.deepEqual(await runCashCommand(ctx), ok(result));
    assert.deepEqual(ctx.calls, [
      { name, args: { target: household, command: fields } },
    ]);
  }
});

test("invalid inputs never dispatch and mismatched or lost receipts never imply success", async () => {
  const input = { ...payment, requestId: uuid(), action: "createIncome" };
  const receipt = { key: id, requestId: input.requestId, version: 1 };
  for (const patch of [
    { action: "other" },
    { cents: 1 },
    { cents: "0" },
    { cents: "1.5" },
    { created_by: userId },
    { expectedVersion: 1 },
    { action: "updateIncome" },
  ]) {
    const ctx = context({ ...input, ...patch }, ok(receipt));
    assert.deepEqual(await runCashCommand(ctx), failure("PT400"));
    assert.deepEqual(ctx.calls, []);
  }
  for (const patch of [
    { requestId: uuid() },
    { key: uuid() },
    { version: null },
    { version: 2 },
    { description: "private" },
  ]) {
    assert.deepEqual(
      await runCashCommand(context(input, ok({ ...receipt, ...patch }))),
      failure("PT503"),
    );
  }
  const lost = context(input, new Error("private"));
  assert.deepEqual(await runCashCommand(lost), failure("PT503"));
  assert.equal(lost.calls.length, 1);
  const conflict = {
    data: null,
    error: { code: "PT409", message: "private", details: "private" },
  };
  assert.deepEqual(
    await runCashCommand(context(input, conflict)),
    failure("PT409"),
  );
  assert.deepEqual(
    await loadCashSnapshot(context(query, conflict)),
    failure("PT409"),
  );
});
