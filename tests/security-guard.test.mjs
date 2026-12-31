import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server.js";
import {
  guardHousehold,
  kindForPath,
  recordDenial,
} from "../src/lib/security/guard.ts";

// 003 T011: denials share one body, record only the request kind, and the
// response never depends on whether recording succeeded.
const origin = "https://spendguard.test";
const user = { id: crypto.randomUUID(), email_confirmed_at: "2024-01-01" };

function call({ scope, result, rpc, pageUserId = user.id }) {
  const household = crypto.randomUUID();
  const recorded = [];
  const client = {
    auth: { getUser: async () => ({ data: { user }, error: null }) },
    from: () => ({
      select() {
        return this;
      },
      eq() {
        return this;
      },
      maybeSingle: async () =>
        scope ?? { data: { id: household }, error: null },
    }),
    rpc:
      rpc ??
      (async (name, args) => {
        recorded.push([name, args]);
        return { error: null };
      }),
  };
  const request = new NextRequest(origin + "/account/write", {
    method: "POST",
    headers: {
      origin,
      host: "spendguard.test",
      "content-type": "application/json",
    },
    body: JSON.stringify({ household, pageUserId, view: "summary" }),
  });
  const schema = { fields: ["view"], parse: (f) => f };
  return guardHousehold(
    request,
    schema,
    async () => result ?? { data: { ok: true }, error: null },
    () => client,
  ).then(async (response) => ({
    status: response.status,
    body: await response.json().catch(() => null),
    recorded,
  }));
}

test("missing, foreign and RPC-denied households give one body and one record", async () => {
  const outcomes = [
    await call({ scope: { data: null, error: null } }),
    await call({ scope: { data: { id: crypto.randomUUID() }, error: null } }),
    await call({ scope: { data: null, error: { code: "42501" } } }),
    await call({ result: { data: null, error: { code: "42501" } } }),
    await call({ pageUserId: crypto.randomUUID() }),
  ];
  for (const outcome of outcomes) {
    assert.equal(outcome.status, 403);
    assert.deepEqual(outcome.body, { error: "access_denied" });
    assert.deepEqual(outcome.recorded, [
      ["record_denial", { kind: "account.write" }],
    ]);
  }
});

test("recording failures never change the response, and successes record nothing", async () => {
  const failing = await call({
    scope: { data: null, error: null },
    rpc: async () => {
      throw new Error("down");
    },
  });
  assert.equal(failing.status, 403);
  assert.deepEqual(failing.body, { error: "access_denied" });
  const ok = await call({});
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.recorded, []);
  const conflict = await call({
    result: { data: null, error: { code: "PT409" } },
  });
  assert.equal(conflict.status, 409);
  assert.deepEqual(conflict.recorded, []);
});

test("request kinds come from known paths only", async () => {
  assert.equal(kindForPath("/account/snapshot"), "account.snapshot");
  assert.equal(
    kindForPath("/account/import/confirm/"),
    "account.import.confirm",
  );
  assert.equal(kindForPath("/unknown/route"), null);
  await recordDenial({ rpc: () => assert.fail("must not record") }, null);
  await recordDenial(null, "expenses.write");
});
