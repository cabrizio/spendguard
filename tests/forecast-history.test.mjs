import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { seedUser, testDatabase } from "./database.mjs";

// T040 specifies the T042 and T043 database contracts before they exist.
// Scenarios report TODO until their migrations are present.
// FORECAST_HISTORY_STRICT=1 fails on a missing migration instead.
//
// public.set_expectation(target, { requestId, month, cents, expectedVersion })
//   Owner only. month is YYYY-MM, cents a nonnegative integer string, "0" is a
//   saved estimate. expectedVersion 0 creates, n updates version n. Returns
//   { requestId, key: month, version }. Replays return the first result.
//
// cash_snapshot statement views with "forecast": true add the raw forecast
// inputs for the household month, independent of the selected statement month
// and page. Without the flag a statement keeps its pre-US3 shape (T049):
//   forecast: {
//     historyStart,  earliest opening, expense or income date, or null
//     months: [{ month, expensesCents }] x3, the months before today's, oldest first
//     current: { month, salaryCents, expensesCents }, the whole month through today
//     expectations: { current: { month, cents, version }, next: { ... } },
//       cents null and version 0 when unset
//   }
// The route applies src/lib/cash-flow/forecast.ts to these inputs (T045).
const expectations = "20261229000800_salary_expectations.sql";
const inputs = "20261229001000_forecast_opt_in.sql";
const denied = { code: "42501" };
const conflict = { code: "PT409" };
const invalid = { code: "PT400" };

function shift(month, offset) {
  const [year, index] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, index - 1 + offset, 1));
  return date.toISOString().slice(0, 7);
}
const day = (month, number) => month + "-" + String(number).padStart(2, "0");

function pending(...migrations) {
  return (
    process.env.FORECAST_HISTORY_STRICT !== "1" &&
    migrations.find(
      (name) =>
        !existsSync(new URL("../supabase/migrations/" + name, import.meta.url)),
    )
  );
}

test("salary expectations and forecast history", async (t) => {
  const db = await testDatabase(t);
  const owner = await seedUser(db),
    member = await seedUser(db),
    outsider = await seedUser(db),
    unverified = await seedUser(db, { verified: false });

  async function sql(query, params = []) {
    try {
      return (await db.query(query, params)).rows;
    } catch (error) {
      // PGlite errors include request parameters. Only report the SQL state.
      const failure = new Error(
        "Database operation failed (" + error.code + ")",
      );
      failure.code = error.code;
      throw failure;
    }
  }
  async function login(actor) {
    await db.exec("set role authenticated");
    await sql("select set_config('request.jwt.claim.sub',$1,false)", [actor]);
  }
  async function admin(run) {
    await db.exec("reset role");
    try {
      return await run();
    } finally {
      await login(owner);
    }
  }

  async function scenario(name, migrations, run) {
    await t.test(name, async (sub) => {
      const missing = pending(...migrations);
      if (missing) {
        sub.todo("Awaiting " + missing);
        return;
      }
      const home = uuid();
      await admin(async () => {
        await sql(
          "insert into households(id,name,owner_id,time_zone) values ($1,'Maple',$2,'UTC')",
          [home, owner],
        );
        await sql(
          "insert into household_members(household_id,user_id) values ($1,$2)",
          [home, member],
        );
      });
      async function rpc(fn, data, target = home) {
        const [row] = await sql(
          `select public.${fn}($1::uuid,$2::jsonb) as result`,
          [target, data],
        );
        return row.result;
      }
      const read = (query) => rpc("cash_snapshot", query);
      const summary = () => read({ view: "summary" });
      const statement = (selection = {}) =>
        read({ view: "statement", forecast: true, ...selection });
      const { today } = await summary();
      const month = today.slice(0, 7);
      const expect = (fields) =>
        rpc("set_expectation", { requestId: uuid(), ...fields });
      async function expense(date, cents) {
        const id = uuid();
        await sql("select create_expense($1,$2,$3,'Groceries','Market',$4)", [
          home,
          id,
          date,
          cents,
        ]);
        return id;
      }
      const income = (date, kind, cents) =>
        rpc("create_income", {
          requestId: uuid(),
          id: uuid(),
          date,
          kind,
          cents,
        });
      async function open(date, cents) {
        const { version, revision, today } = await rpc("preview_opening", {
          date,
          cents,
        });
        return rpc("set_opening", {
          requestId: uuid(),
          date,
          cents,
          expectedVersion: version,
          revision,
          today,
        });
      }
      async function revision() {
        const [row] = await sql(
          "select revision::text from cash_state where household_id=$1",
          [home],
        );
        return row.revision;
      }
      async function counts() {
        const [row] = await admin(() =>
          sql(
            `select (select count(*) from income_payments where household_id=$1)::int as income,
                    (select count(*) from expenses where household_id=$1)::int as expenses,
                    (select count(*) from budgets where household_id=$1)::int as budgets,
                    (select coalesce(sum(limit_cents),0)::text from budgets where household_id=$1) as limits`,
            [home],
          ),
        );
        return row;
      }
      await login(owner);
      await run({
        home,
        today,
        month,
        rpc,
        read,
        summary,
        statement,
        expect,
        expense,
        income,
        open,
        revision,
        counts,
      });
    });
  }

  await scenario(
    "expectations have RLS, minimal columns and no direct app writes",
    [expectations],
    async ({ home, month, expect }) => {
      await admin(async () => {
        const [table] = await sql(
          "select relrowsecurity from pg_class where oid='public.salary_expectations'::regclass",
        );
        assert.ok(table.relrowsecurity);
        const columns = await sql(
          "select attname from pg_attribute where attrelid='public.salary_expectations'::regclass and attnum>0 and not attisdropped order by attname",
        );
        assert.deepEqual(
          columns.map((column) => column.attname),
          ["amount_cents", "household_id", "month", "version"],
        );
        const [grants] = await sql(
          `select has_table_privilege('authenticated','public.salary_expectations','select') as reads,
                  has_table_privilege('authenticated','public.salary_expectations','insert,update,delete') as writes,
                  has_table_privilege('anon','public.salary_expectations','select') as anonymous,
                  has_function_privilege('authenticated','public.set_expectation(uuid,jsonb)','execute') as command,
                  has_function_privilege('anon','public.set_expectation(uuid,jsonb)','execute') as anonymous_command`,
        );
        assert.deepEqual(grants, {
          reads: true,
          writes: false,
          anonymous: false,
          command: true,
          anonymous_command: false,
        });
      });
      for (const attempt of [
        "insert into salary_expectations(household_id,month,amount_cents) values ($1,$2,1)",
        "update salary_expectations set amount_cents=1 where household_id=$1 and month=$2",
        "update salary_expectations set version=9 where household_id=$1 and month=$2",
        "delete from salary_expectations where household_id=$1 and month=$2",
      ])
        await assert.rejects(sql(attempt, [home, month + "-01"]), denied);
      await expect({ month, cents: "200000", expectedVersion: 0 });
      await assert.rejects(
        sql(
          "update salary_expectations set amount_cents=1 where household_id=$1",
          [home],
        ),
        denied,
      );
    },
  );

  await scenario(
    "only the owner sets a versioned expectation, including zero",
    [expectations],
    async ({ home, month, rpc, revision }) => {
      const next = shift(month, 1);
      const command = {
        requestId: uuid(),
        month: next,
        cents: "200000",
        expectedVersion: 0,
      };
      const before = await revision();
      const created = await rpc("set_expectation", command);
      assert.deepEqual(created, {
        requestId: command.requestId,
        key: next,
        version: 1,
      });
      const after = await revision();
      assert.equal(BigInt(after), BigInt(before) + 1n);

      // Replay precedes the stale-version check and changes nothing.
      assert.deepEqual(await rpc("set_expectation", command), created);
      assert.equal(await revision(), after);
      await assert.rejects(
        rpc("set_expectation", { ...command, cents: "200001" }),
        conflict,
      );
      await assert.rejects(
        rpc("set_expectation", { ...command, requestId: uuid() }),
        conflict,
      );

      const zero = { requestId: uuid(), month: next, cents: "0" };
      assert.deepEqual(
        await rpc("set_expectation", { ...zero, expectedVersion: 1 }),
        { requestId: zero.requestId, key: next, version: 2 },
      );
      await assert.rejects(
        rpc("set_expectation", {
          requestId: uuid(),
          month: next,
          cents: "1",
          expectedVersion: 1,
        }),
        conflict,
      );
      // Each month has its own version.
      assert.equal(
        (
          await rpc("set_expectation", {
            requestId: uuid(),
            month,
            cents: "150000",
            expectedVersion: 0,
          })
        ).version,
        1,
      );

      const stored = () =>
        sql(
          "select to_char(month,'YYYY-MM') as month, amount_cents::text as cents, version from salary_expectations where household_id=$1 order by month",
          [home],
        );
      const saved = [
        { month, cents: "150000", version: 1 },
        { month: next, cents: "0", version: 2 },
      ];
      await login(member);
      assert.deepEqual(await stored(), saved);
      await assert.rejects(
        rpc("set_expectation", {
          requestId: uuid(),
          month: next,
          cents: "1",
          expectedVersion: 2,
        }),
        denied,
      );
      // A member cannot replay the owner's request either.
      await assert.rejects(rpc("set_expectation", command), denied);
      await login(outsider);
      assert.deepEqual(await stored(), []);
      await assert.rejects(
        rpc("set_expectation", {
          requestId: uuid(),
          month: next,
          cents: "1",
          expectedVersion: 2,
        }),
        denied,
      );
      await login(owner);
      assert.deepEqual(await stored(), saved);
    },
  );

  await scenario(
    "an unverified owner cannot set expectations",
    [expectations],
    async ({ month }) => {
      const pine = uuid();
      await admin(() =>
        sql(
          "insert into households(id,name,owner_id,time_zone) values ($1,'Pine',$2,'UTC')",
          [pine, unverified],
        ),
      );
      await login(unverified);
      await assert.rejects(
        sql("select public.set_expectation($1::uuid,$2::jsonb)", [
          pine,
          { requestId: uuid(), month, cents: "1", expectedVersion: 0 },
        ]),
        denied,
      );
      await admin(async () =>
        assert.deepEqual(
          await sql("select * from salary_expectations where household_id=$1", [
            pine,
          ]),
          [],
        ),
      );
    },
  );

  await scenario(
    "invalid expectation commands save nothing",
    [expectations],
    async ({ home, month, rpc, revision }) => {
      const valid = {
        requestId: uuid(),
        month,
        cents: "200000",
        expectedVersion: 0,
      };
      const before = await revision();
      for (const patch of [
        { month: "2026-13" },
        { month: "2026-1" },
        { month: "0000-01" },
        { month: month + "-01" },
        { month: 202601 },
        { cents: "-1" },
        { cents: "1.5" },
        { cents: "01" },
        { cents: "-0" },
        { cents: "1000000000" },
        { cents: 200000 },
        { cents: null },
        { expectedVersion: -1 },
        { expectedVersion: "0" },
        { expectedVersion: 1.5 },
        { requestId: "not-a-uuid" },
        { id: uuid() },
        { actor: uuid() },
        { household: home },
      ])
        await assert.rejects(
          rpc("set_expectation", { ...valid, ...patch }),
          invalid,
          JSON.stringify(patch),
        );
      for (const field of Object.keys(valid)) {
        const rest = Object.fromEntries(
          Object.entries(valid).filter(([key]) => key !== field),
        );
        await assert.rejects(rpc("set_expectation", rest), invalid, field);
      }
      await assert.rejects(rpc("set_expectation", "[]"), invalid);
      assert.equal(await revision(), before);
      assert.deepEqual(
        await sql("select * from salary_expectations where household_id=$1", [
          home,
        ]),
        [],
      );
      // The limit itself is valid.
      assert.equal(
        (
          await rpc("set_expectation", {
            ...valid,
            cents: "999999999",
          })
        ).version,
        1,
      );
    },
  );

  await scenario(
    "expectations never post income or change cash, budgets or statements",
    [expectations, inputs],
    async ({
      home,
      month,
      today,
      expect,
      income,
      expense,
      summary,
      statement,
      counts,
    }) => {
      await admin(() =>
        sql("insert into budgets values ($1,$2,'Groceries',70000)", [
          home,
          month + "-01",
        ]),
      );
      await expense(today, 2505);
      await income(today, "salary", "120000");
      const before = {
        counts: await counts(),
        cash: (await summary()).cashCents,
        statement: (await statement()).statement,
      };
      await expect({ month, cents: "200000", expectedVersion: 0 });
      await expect({ month: shift(month, 1), cents: "0", expectedVersion: 0 });
      assert.deepEqual(
        {
          counts: await counts(),
          cash: (await summary()).cashCents,
          statement: (await statement()).statement,
        },
        before,
      );
      assert.equal(before.cash, "117495");
      assert.deepEqual(before.counts, {
        income: 1,
        expenses: 1,
        budgets: 1,
        limits: "70000",
      });
    },
  );

  await scenario(
    "statements carry household forecast inputs for any selected month",
    [expectations, inputs],
    async ({ month, today, expect, expense, income, summary, statement }) => {
      const [first, second, third] = [-3, -2, -1].map((n) => shift(month, n));
      await expense(day(first, 1), 120000);
      await expense(day(second, 28), 150000);
      await expense(day(third, 1), 100000);
      await expense(day(third, 15), 80000);
      await expense(today, 6505);
      await income(today, "salary", "120000");
      await income(today, "extra", "15000");
      await income(day(third, 20), "salary", "200000");
      await expect({ month, cents: "200000", expectedVersion: 0 });

      const forecast = {
        historyStart: day(first, 1),
        months: [
          { month: first, expensesCents: "120000" },
          { month: second, expensesCents: "150000" },
          { month: third, expensesCents: "180000" },
        ],
        // Extra income is cash, not salary received.
        current: { month, salaryCents: "120000", expensesCents: "6505" },
        expectations: {
          current: { month, cents: "200000", version: 1 },
          next: { month: shift(month, 1), cents: null, version: 0 },
        },
      };
      const current = await statement();
      assert.deepEqual(current.forecast, forecast);
      assert.equal(current.cashCents, "-121505");
      // Selection, paging and budget browsing never move the window.
      for (const selection of [
        { month },
        { month: first },
        { month: shift(month, -14), page: 2 },
      ])
        assert.deepEqual((await statement(selection)).forecast, forecast);
      assert.equal("forecast" in (await summary()), false);
    },
  );

  await scenario(
    "history start follows openings, income, backdating and deletion",
    [expectations, inputs],
    async ({ home, month, statement, expense, income, open, read }) => {
      const [first, second, third] = [-3, -2, -1].map((n) => shift(month, n));
      const history = async () => {
        const { forecast } = await statement();
        return [
          forecast.historyStart,
          forecast.months.map((entry) => entry.expensesCents),
        ];
      };
      // Missing history still reports the three months, all empty.
      const empty = await statement();
      assert.equal(empty.forecast.historyStart, null);
      assert.deepEqual(
        empty.forecast.months.map((entry) => entry.month),
        [first, second, third],
      );
      assert.deepEqual((await history())[1], ["0", "0", "0"]);
      assert.deepEqual(empty.forecast.current, {
        month,
        salaryCents: "0",
        expensesCents: "0",
      });

      await expense(day(third, 15), 1000);
      assert.deepEqual(await history(), [day(third, 15), ["0", "0", "1000"]]);
      // Income starts history but is never spending.
      await income(day(second, 20), "extra", "5000");
      assert.deepEqual(await history(), [day(second, 20), ["0", "0", "1000"]]);
      const backdated = await expense(day(first, 1), 2000);
      assert.deepEqual(await history(), [day(first, 1), ["2000", "0", "1000"]]);

      // A conditional read after a backdated change is never unchanged.
      const query = { view: "statement", forecast: true };
      const seen = await read(query);
      const known = {
        ...query,
        pageUserId: owner,
        household: home,
        revision: seen.revision,
        today: seen.today,
      };
      assert.deepEqual(await read({ ...query, known }), { unchanged: true });
      await sql("select delete_expense($1,$2,1)", [home, backdated]);
      const changed = await read({ ...query, known });
      assert.ok(BigInt(changed.revision) > BigInt(seen.revision));
      assert.deepEqual(
        [
          changed.forecast.historyStart,
          changed.forecast.months[0].expensesCents,
        ],
        [day(second, 20), "0"],
      );

      // Moving a purchase between months moves its spending.
      const [moved] = await sql(
        "select id from expenses where household_id=$1",
        [home],
      );
      await sql("select update_expense($1,$2,1,$3,'Groceries','Market',1000)", [
        home,
        moved.id,
        day(second, 10),
      ]);
      assert.deepEqual(await history(), [day(second, 10), ["0", "1000", "0"]]);

      // An explicit opening counts even without activity that day.
      await open(day(first, 5), "50000");
      assert.deepEqual(await history(), [day(first, 5), ["0", "1000", "0"]]);
    },
  );

  await scenario(
    "spending history and current actuals include activity before an opening",
    [expectations, inputs],
    async ({ month, today, statement, expense, income, open }) => {
      const [first, second, third] = [-3, -2, -1].map((n) => shift(month, n));
      await expense(day(first, 1), 120000);
      await expense(day(second, 1), 150000);
      await expense(day(third, 1), 180000);
      const early = today.slice(8) !== "01";
      if (early) {
        await expense(day(month, 1), 2505);
        await income(day(month, 1), "salary", "100000");
      }
      await expense(today, 4000);
      await open(today, "50000");
      const { cashCents, forecast } = await statement();
      // The opening excludes earlier entries from cash but not from history.
      assert.equal(cashCents, "46000");
      assert.equal(forecast.historyStart, day(first, 1));
      assert.deepEqual(
        forecast.months.map((entry) => entry.expensesCents),
        ["120000", "150000", "180000"],
      );
      assert.deepEqual(forecast.current, {
        month,
        salaryCents: early ? "100000" : "0",
        expensesCents: early ? "6505" : "4000",
      });
    },
  );

  await scenario(
    "empty covered months are zero and partial months keep their totals",
    [expectations, inputs],
    async ({ month, statement, expense }) => {
      const [first, , third] = [-3, -2, -1].map((n) => shift(month, n));
      await expense(day(first, 10), 500);
      await expense(day(third, 3), 700);
      const { forecast } = await statement();
      // The calculation, not the database, withholds incomplete months.
      assert.equal(forecast.historyStart, day(first, 10));
      assert.deepEqual(
        forecast.months.map((entry) => entry.expensesCents),
        ["500", "0", "700"],
      );
    },
  );

  await scenario(
    "expectation versions and stale writes appear in conditional reads",
    [expectations, inputs],
    async ({ home, month, expect, read, rpc }) => {
      const query = { view: "statement", forecast: true };
      const validator = (snapshot) => ({
        ...query,
        pageUserId: owner,
        household: home,
        revision: snapshot.revision,
        today: snapshot.today,
      });
      const first = await read(query);
      await expect({ month, cents: "200000", expectedVersion: 0 });
      const next = shift(month, 1);
      const command = {
        requestId: uuid(),
        month: next,
        cents: "180000",
        expectedVersion: 0,
      };
      await rpc("set_expectation", command);
      const second = await read({ ...query, known: validator(first) });
      assert.deepEqual(second.forecast.expectations, {
        current: { month, cents: "200000", version: 1 },
        next: { month: next, cents: "180000", version: 1 },
      });

      // Stale writes and replays leave the validator current.
      await assert.rejects(
        expect({ month: next, cents: "1", expectedVersion: 0 }),
        conflict,
      );
      await rpc("set_expectation", command);
      assert.deepEqual(await read({ ...query, known: validator(second) }), {
        unchanged: true,
      });

      await expect({ month: next, cents: "0", expectedVersion: 1 });
      const third = await read({ ...query, known: validator(second) });
      assert.deepEqual(third.forecast.expectations.next, {
        month: next,
        cents: "0",
        version: 2,
      });
      // Expectations for other months never enter the forecast inputs.
      await expect({ month: shift(month, 2), cents: "1", expectedVersion: 0 });
      await expect({ month: shift(month, -1), cents: "1", expectedVersion: 0 });
      assert.deepEqual(
        (await read(query)).forecast.expectations,
        third.forecast.expectations,
      );
    },
  );

  await scenario(
    "statements omit forecast inputs unless they opt in",
    [expectations, inputs],
    async ({ home, month, today, expense, read, statement }) => {
      await expense(today, 2505);
      // Builds before US3 send no flag and receive the original statement.
      const plain = await read({ view: "statement" });
      const { forecast, ...rest } = await statement();
      assert.equal("forecast" in plain, false);
      assert.deepEqual(rest, plain);
      assert.equal(forecast.current.month, month);
      for (const query of [
        { view: "statement", forecast: false },
        { view: "statement", forecast: "true" },
        { view: "statement", forecast: 1 },
        { view: "summary", forecast: true },
      ])
        await assert.rejects(read(query), invalid, JSON.stringify(query));
      // A validator for one shape never matches the other.
      const known = {
        view: "statement",
        pageUserId: owner,
        household: home,
        revision: plain.revision,
        today: plain.today,
      };
      assert.deepEqual(await read({ view: "statement", known }), {
        unchanged: true,
      });
      const full = await read({ view: "statement", forecast: true, known });
      assert.equal(full.forecast.current.month, month);
      assert.deepEqual(
        await read({
          view: "statement",
          forecast: true,
          known: { ...known, forecast: true },
        }),
        { unchanged: true },
      );
    },
  );

  await scenario(
    "members read forecast inputs; outsiders and removed members get nothing",
    [expectations, inputs],
    async ({ home, month, expect, statement }) => {
      await expect({ month, cents: "200000", expectedVersion: 0 });
      const ownerView = (await statement()).forecast;
      await login(member);
      assert.deepEqual((await statement()).forecast, ownerView);
      await login(outsider);
      assert.equal(await statement(), null);
      await admin(() =>
        sql(
          "delete from household_members where household_id=$1 and user_id=$2",
          [home, member],
        ),
      );
      await login(member);
      assert.equal(await statement(), null);
      await login(owner);
    },
  );
});
