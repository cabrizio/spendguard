import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server.js";
import { accountRequest } from "../src/app/account/request.ts";

const origin = "https://spendguard.test";
const user = { id: crypto.randomUUID(), email_confirmed_at: "2024-01-01" };
const household = crypto.randomUUID();
const body = { household, pageUserId: user.id, view: "summary" };
const schema = {
  fields: ["view"],
  parse: (input) => (input.view === "summary" ? { view: input.view } : null),
};

async function run(status, options = {}) {
  const request = new NextRequest(origin + "/account/snapshot", {
    method: options.method ?? "POST",
    headers: {
      origin,
      host: "spendguard.test",
      "content-type": "application/json; charset=utf-8",
      ...options.headers,
    },
    body: options.raw ?? JSON.stringify({ ...body, ...options.fields }),
  });
  const calls = [];
  const client = {
    auth: {
      getUser: async () => {
        calls.push("auth");
        return { data: { user }, error: null, ...options.auth };
      },
    },
    from(table) {
      calls.push("scope");
      assert.equal(table, "households");
      return {
        select(column) {
          assert.equal(column, "id");
          return this;
        },
        eq(column, id) {
          assert.equal(column, "id");
          assert.equal(id, household);
          return this;
        },
        async maybeSingle() {
          return options.scope ?? { data: { id: household }, error: null };
        },
      };
    },
  };
  function create(req, res) {
    assert.equal(req, request);
    res.cookies.set("session", "renewed", { httpOnly: true });
    res.cookies.set("stale", "", { maxAge: 0 });
    res.headers.set("Pragma", "no-cache");
    res.headers.set("Cache-Control", "no-cache");
    return client;
  }
  async function handle(context) {
    calls.push("handle");
    assert.equal(context.client, client);
    assert.equal(context.household, household);
    assert.equal(context.userId, user.id);
    assert.deepEqual(context.input, { view: "summary" });
    if (options.throws) throw new Error("private details");
    return options.result ?? { data: { ok: true }, error: null };
  }
  const response = await accountRequest(request, schema, handle, create);
  assert.equal(response.status, status);
  assert.deepEqual(calls, options.calls ?? ["auth", "scope", "handle"]);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  if (calls.length) {
    assert.equal(response.headers.get("pragma"), "no-cache");
    assert.equal(response.cookies.get("session").value, "renewed");
    assert.deepEqual(response.headers.getSetCookie(), [
      "session=renewed; Path=/; HttpOnly",
      "stale=; Path=/; Max-Age=0",
    ]);
  }
  if (status === 204) assert.equal(await response.text(), "");
  else if (status === 200)
    assert.deepEqual(await response.json(), { ok: true });
  else {
    const error = await response.json();
    assert.deepEqual(Object.keys(error), ["error"]);
    assert.match(error.error, /^[a-z_]+$/);
  }
}

test("only same-origin, bounded JSON POSTs with exact fields reach Auth", async () => {
  const early = (status, options) => run(status, { calls: [], ...options });
  await early(405, { method: "PUT" });
  for (const value of [
    "",
    "null",
    "https://elsewhere.test",
    "http://spendguard.test",
  ])
    await early(403, { headers: { origin: value } });
  for (const type of ["text/plain", "application/jsonp", ""])
    await early(415, { headers: { "content-type": type } });
  for (const raw of ["{", "[]", "null", "123"]) await early(400, { raw });
  for (const fields of [
    { household: 1 },
    { pageUserId: undefined },
    { view: "other" },
    { actor: user.id },
    { role: "owner" },
    { unknown: 0 },
  ])
    await early(400, { fields });
  await early(413, { raw: " ".repeat(1024 * 1024 + 1) });
});

test("session changes, lost membership and unavailable services stop dispatch", async () => {
  const calls = ["auth"];
  await run(401, { calls, auth: { data: { user: null } } });
  await run(401, {
    calls,
    auth: { data: { user: { ...user, email_confirmed_at: null } } },
  });
  await run(401, { calls, auth: { error: { status: 401 } } });
  await run(503, {
    calls,
    auth: { error: { status: 500, message: "private details" } },
  });
  await run(403, { calls, fields: { pageUserId: crypto.randomUUID() } });
  for (const data of [null, { id: crypto.randomUUID() }])
    await run(403, { calls: ["auth", "scope"], scope: { data, error: null } });
  await run(503, {
    calls: ["auth", "scope"],
    scope: { data: null, error: { code: "unknown" } },
  });
});

test("success, unchanged and safe failures retain refresh cookies and private headers", async () => {
  await run(200);
  await run(204, { result: { unchanged: true } });
  await run(503, { throws: true });
  for (const [code, status] of Object.entries({
    PT400: 400,
    23514: 400,
    42501: 403,
    PT409: 409,
    PT413: 413,
    PT415: 415,
    unknown: 503,
  }))
    await run(status, {
      result: {
        error: { code, message: "private details" },
        data: { secret: true },
      },
    });
});
