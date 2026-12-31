import assert from "node:assert/strict";
import { test } from "node:test";
import { createAccountStore } from "../src/components/use-account-snapshot.ts";
import { forecastNextMonth } from "../src/lib/cash-flow/forecast.ts";
import { parseSnapshot } from "../src/lib/cash-flow/snapshot.ts";

const scope = {
  pageUserId: crypto.randomUUID(),
  household: crypto.randomUUID(),
  view: "summary",
};
const initial = {
  household: scope.household,
  today: "2024-04-30",
  revision: "9007199254740992",
  cashCents: "200000",
  savedCents: "0",
  combinedCents: "200000",
  opening: { date: "2024-04-01", cents: "0", assumed: true, version: 0 },
};
const changed = { ...initial, revision: "9007199254740993" };

function fixture(t, seed = initial, selection = scope) {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { hidden: false });
  const pending = [];
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document });
  t.mock.method(
    globalThis,
    "fetch",
    (url, init) =>
      new Promise((resolve) => {
        pending.push({ url, init, body: JSON.parse(init.body), resolve });
      }),
  );
  const onChange = t.mock.fn();
  const store = createAccountStore(selection, seed, onChange);
  const stop = store.subscribe(() => {});
  t.after(() => {
    stop();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
  async function reply(index, data, status = 200) {
    pending[index].resolve({ status, json: async () => data });
    await new Promise((resolve) => setImmediate(resolve));
  }
  return {
    ...store,
    stop,
    pending,
    reply,
    onChange,
    tick: (ms) => t.mock.timers.tick(ms),
    event: (name) => window.dispatchEvent(new Event(name)),
    hide(hidden) {
      document.hidden = hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    },
  };
}

test("polls once per two seconds and refreshes related views only on revision or local day change", async (t) => {
  const view = fixture(t);
  const [first] = view.pending;
  assert.equal(first.url, "/account/snapshot");
  assert.equal(first.init.method, "POST");
  assert.equal(first.init.cache, "no-store");
  assert.deepEqual(first.body, {
    ...scope,
    known: { ...scope, today: initial.today, revision: initial.revision },
  });
  view.tick(2000);
  assert.equal(view.pending.length, 1);
  await view.reply(0, null, 204);
  view.tick(1999);
  assert.equal(view.pending.length, 1);
  view.tick(1);
  await view.reply(1, changed);
  assert.equal(view.getSnapshot().snapshot.revision, changed.revision);
  assert.equal(view.onChange.mock.callCount(), 1);
  view.tick(2000);
  await view.reply(2, { ...changed, today: "2024-05-01" });
  assert.equal(view.getSnapshot().snapshot.today, "2024-05-01");
  assert.equal(view.onChange.mock.callCount(), 2);
  view.event("focus");
  await view.reply(3, null, 204);
  assert.equal(view.onChange.mock.callCount(), 2);
});

test("confirmed saves replace in-flight reads and late replies cannot update an abandoned view", async (t) => {
  const view = fixture(t);
  view.afterSave();
  assert.ok(view.pending[0].init.signal.aborted);
  assert.equal(view.pending.length, 2);
  assert.equal(view.getSnapshot().canWrite, false);
  await view.reply(1, changed);
  await view.reply(0, null, 403);
  assert.equal(view.getSnapshot().status, "ready");
  assert.deepEqual(view.getSnapshot().snapshot, changed);
  view.event("focus");
  await view.reply(2, initial);
  assert.deepEqual(view.getSnapshot().snapshot, changed);
  assert.equal(view.getSnapshot().canWrite, false);
  view.retry();
  view.stop();
  assert.ok(view.pending[3].init.signal.aborted);
  await view.reply(3, null, 401);
  view.tick(6000);
  view.event("focus");
  assert.equal(view.pending.length, 4);
  assert.equal(view.onChange.mock.callCount(), 1);
});

test("offline and failed reads preserve confirmed cash and block writes until verified", async (t) => {
  const view = fixture(t);
  view.event("offline");
  assert.equal(view.getSnapshot().status, "stale");
  assert.equal(view.getSnapshot().canWrite, false);
  assert.deepEqual(view.getSnapshot().snapshot, initial);
  view.tick(6000);
  assert.equal(view.pending.length, 1);
  view.event("online");
  assert.equal(view.getSnapshot().canWrite, false);
  await view.reply(1, null, 503);
  assert.equal(view.getSnapshot().status, "stale");
  view.retry();
  await view.reply(2, null, 204);
  assert.equal(view.getSnapshot().canWrite, true);
  view.tick(2000);
  view.tick(5000);
  assert.ok(view.pending[3].init.signal.aborted);
  assert.equal(view.getSnapshot().canWrite, false);
});

test("suspension hides cash through a failed resume and denial permanently clears the view", async (t) => {
  const view = fixture(t);
  view.hide(true);
  assert.equal(view.getSnapshot().hidden, true);
  assert.equal(view.getSnapshot().canWrite, false);
  view.tick(6000);
  assert.equal(view.pending.length, 1);
  view.hide(false);
  await view.reply(1, null, 503);
  assert.equal(view.getSnapshot().hidden, true);
  view.retry();
  await view.reply(2, null, 204);
  assert.equal(view.getSnapshot().hidden, false);
  view.event("pagehide");
  view.event("pageshow");
  assert.equal(view.getSnapshot().hidden, true);
  await view.reply(3, null, 403);
  assert.equal(view.getSnapshot().status, "denied");
  assert.equal(view.getSnapshot().snapshot, null);
  view.retry();
  view.event("focus");
  view.tick(6000);
  assert.equal(view.pending.length, 4);
});

test("wrong household, invalid cents and unsolicited 204 never authorize writes", async (t) => {
  const view = fixture(t, null);
  assert.deepEqual(view.pending[0].body, scope);
  await view.reply(0, null, 204);
  assert.equal(view.getSnapshot().status, "unavailable");
  for (const data of [
    { ...initial, household: crypto.randomUUID() },
    { ...initial, cashCents: 0 },
  ]) {
    view.retry();
    await view.reply(view.pending.length - 1, data);
    assert.equal(view.getSnapshot().snapshot, null);
    assert.equal(view.getSnapshot().canWrite, false);
  }
  view.retry();
  await view.reply(3, initial);
  assert.equal(view.getSnapshot().canWrite, true);
  view.event("focus");
  await view.reply(4, null, 401);
  assert.equal(view.getSnapshot().snapshot, null);
  assert.equal(view.getSnapshot().canWrite, false);
});

test("statement requests retain explicit month and page and reject unrelated server data", async (t) => {
  const selection = { ...scope, view: "statement", month: "2024-03", page: 2 };
  const view = fixture(t, initial, selection);
  assert.deepEqual(view.pending[0].body, selection);
  await view.reply(0, initial);
  assert.equal(view.getSnapshot().snapshot, null);
  assert.equal(view.getSnapshot().canWrite, false);
  const statement = {
    month: selection.month,
    page: selection.page,
    start: "2024-03-01",
    end: "2024-03-31",
    hasMore: false,
    beforeOpening: false,
    openingCents: "0",
    salaryCents: "200000",
    extraCents: "0",
    incomeCents: "200000",
    expensesCents: "0",
    closingCents: "200000",
    rows: [],
  };
  const expectations = {
    current: { month: "2024-04", cents: null, version: 0 },
    next: { month: "2024-05", cents: "200000", version: 1 },
  };
  const actuals = { salaryCents: "0", expensesCents: "0" };
  const forecast = {
    ...forecastNextMonth({
      today: initial.today,
      historyStart: statement.start,
      cashCents: initial.cashCents,
      monthlyExpensesCents: {},
      current: { expectedSalaryCents: null, ...actuals },
      nextExpectedSalaryCents: "200000",
    }),
    expectations,
    actuals,
  };
  const data = {
    ...initial,
    opening: { ...initial.opening, date: statement.start },
    statement,
    forecast,
  };
  // A statement without its forecast, or one for another month, is rejected.
  const parse = (value) => parseSnapshot(value, scope.household, selection);
  assert.deepEqual(parse(data), data);
  assert.equal(parse({ ...data, forecast: undefined }), null);
  assert.equal(
    parse({
      ...data,
      forecast: {
        ...forecast,
        current: { ...forecast.current, month: "2024-03" },
      },
    }),
    null,
  );
  assert.equal(parse({ ...initial, forecast }), null);
  view.retry();
  await view.reply(1, data);
  assert.equal(view.getSnapshot().canWrite, true);
  view.tick(2000);
  assert.deepEqual(view.pending[2].body.known, {
    ...selection,
    today: data.today,
    revision: data.revision,
  });
  await view.reply(2, { ...data, statement: { ...statement, page: 1 } });
  assert.deepEqual(view.getSnapshot().snapshot, data);
  assert.equal(view.getSnapshot().canWrite, false);
});

test("restoring a frozen page rechecks connectivity if the online event was missed", async (t) => {
  const view = fixture(t);
  view.event("offline");
  view.event("pagehide");
  view.event("pageshow");
  assert.equal(view.getSnapshot().hidden, true);
  assert.equal(view.pending.length, 2);
  await view.reply(1, null, 204);
  assert.equal(view.getSnapshot().canWrite, true);
  view.denyAccess(401);
  assert.equal(view.getSnapshot().status, "signed-out");
  assert.equal(view.getSnapshot().snapshot, null);
});
