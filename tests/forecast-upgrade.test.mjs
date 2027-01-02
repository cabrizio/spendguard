import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { seedUser, stagedDatabase, testDatabase } from "./database.mjs";
import { candidate, confirmation, selection } from "./import-fixtures.mjs";

// T049. Rehearse the US3 upgrade on a populated embedded database, the
// import-once rule for forecast history, and a backup restored elsewhere.
const beforeForecast = "20261229000700_confirm_import.sql";
// Later features rehearse their own upgrades (003: vault-upgrade.test.mjs).
const lastForecast = "20261229001000_forecast_opt_in.sql";

function shift(month, offset) {
  const [year, index] = month.split("-").map(Number);
  return new Date(Date.UTC(year, index - 1 + offset, 1))
    .toISOString()
    .slice(0, 7);
}

function client(db) {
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
  async function rpc(name, target, data) {
    const [row] = await sql(
      `select public.${name}($1::uuid,$2::jsonb) as result`,
      [target, data],
    );
    return row.result;
  }
  return { sql, login, rpc };
}

// Grants on every app-visible table, column and function, by role.
async function grants(sql) {
  return sql(`
    select 'table' as kind, table_schema || '.' || table_name as name, grantee, privilege_type
      from information_schema.role_table_grants
      where grantee in ('anon','authenticated','spendguard_cash_writer')
    union all
    select 'column', table_schema || '.' || table_name || '.' || column_name, grantee, privilege_type
      from information_schema.column_privileges
      where grantee in ('anon','authenticated','spendguard_cash_writer')
    union all
    select 'function', routine_schema || '.' || routine_name, grantee, privilege_type
      from information_schema.routine_privileges
      where grantee in ('anon','authenticated','spendguard_cash_writer')
    order by 1, 2, 3, 4`);
}

test("populated upgrade keeps every existing read, total and grant and adds an opt-in forecast", async (t) => {
  const { db, applyRemaining } = await stagedDatabase(t, beforeForecast);
  const { sql, login, rpc } = client(db);
  const owner = await seedUser(db),
    member = await seedUser(db);
  const home = uuid();
  await sql(
    "insert into households(id,name,owner_id,time_zone) values ($1,'Maple',$2,'UTC')",
    [home, owner],
  );
  await sql(
    "insert into household_members(household_id,user_id) values ($1,$2)",
    [home, member],
  );
  await sql("insert into budgets values ($1,'2024-04-01','Groceries',70000)", [
    home,
  ]);
  await login(owner);
  const { today } = await rpc("cash_snapshot", home, { view: "summary" });
  const month = today.slice(0, 7);

  // Story 1 April, history in earlier months and one confirmed import.
  for (const [date, cents] of [
    ["2024-03-31", 1000],
    ["2024-04-01", 2505],
    [shift(month, -2) + "-01", 150000],
  ])
    await sql("select create_expense($1,$2,$3,'Groceries','Market',$4)", [
      home,
      uuid(),
      date,
      cents,
    ]);
  const preview = await rpc("preview_opening", home, {
    date: "2024-04-01",
    cents: "50000",
  });
  await rpc("set_opening", home, {
    requestId: uuid(),
    date: "2024-04-01",
    cents: "50000",
    expectedVersion: preview.version,
    revision: preview.revision,
    today: preview.today,
  });
  await login(member);
  await rpc("create_income", home, {
    requestId: uuid(),
    id: uuid(),
    date: "2024-04-08",
    kind: "extra",
    cents: "15000",
  });
  const row = { ...selection("salary", "200000"), date: "2024-04-05" };
  const review = await rpc("import_matches", home, {
    candidates: [candidate(row)],
  });
  const imported = confirmation(review, [row]);
  assert.deepEqual(await rpc("confirm_import", home, imported), {
    requestId: imported.requestId,
    saved: 1,
    skipped: 0,
  });

  const reads = async () => ({
    summary: await rpc("cash_snapshot", home, { view: "summary" }),
    april: await rpc("cash_snapshot", home, {
      view: "statement",
      month: "2024-04",
    }),
    current: await rpc("cash_snapshot", home, { view: "statement" }),
    totals: await sql("select * from monthly_totals($1,'2024-04-01')", [home]),
    categories: await sql(
      "select * from monthly_category_totals($1,'2024-04-01') order by category",
      [home],
    ),
    // Import replay still returns the original counts after the upgrade.
    replay: await rpc("confirm_import", home, imported),
  });
  const before = await reads();
  assert.equal(before.summary.cashCents, "112495");
  await db.exec("reset role");
  const grantsBefore = await grants(sql);
  await applyRemaining(lastForecast);
  const grantsAfter = await grants(sql);

  // Existing grants are untouched. New ones cover only the new objects.
  const key = (g) => [g.kind, g.name, g.grantee, g.privilege_type].join(" ");
  const added = grantsAfter.filter(
    (g) => !grantsBefore.some((b) => key(b) === key(g)),
  );
  assert.deepEqual(
    grantsBefore.filter((g) => !grantsAfter.some((a) => key(a) === key(g))),
    [],
  );
  assert.ok(added.length > 0);
  // Later migrations also run here. Spec 003's households.currency column
  // inherits the table's existing select and insert grants.
  for (const grant of added)
    assert.match(
      grant.name,
      /^(public\.salary_expectations(\.\w+)?|public\.set_expectation|private\.write_expectation|public\.households\.currency)$/,
    );

  await login(member);
  // Every read a build before US3 makes is identical, statements included,
  // so that build stays a safe rollback target.
  assert.deepEqual(await reads(), before);
  for (const month_ of ["2024-04", undefined]) {
    const query = { view: "statement", forecast: true };
    if (month_) query.month = month_;
    const { forecast, ...rest } = await rpc("cash_snapshot", home, query);
    assert.deepEqual(rest, month_ ? before.april : before.current);
    assert.equal(forecast.historyStart, "2024-03-31");
    assert.deepEqual(forecast.months[1], {
      month: shift(month, -2),
      expensesCents: "150000",
    });
  }

  // Writes from the previous app keep working on the new schema.
  await sql("select create_expense($1,$2,$3,'Groceries','Bus',4000)", [
    home,
    uuid(),
    "2024-04-10",
  ]);
  const [direct] = await sql(
    `insert into expenses(household_id,spent_on,category,payee,amount_cents)
     values ($1,'2024-04-11','Other','Direct',1) returning save_order::int as n`,
    [home],
  );
  assert.ok(direct.n > 0);
  assert.equal(
    (await rpc("cash_snapshot", home, { view: "summary" })).cashCents,
    "108494",
  );
});

test("imported purchases enter the forecast average once", async (t) => {
  const db = await testDatabase(t);
  const { sql, login, rpc } = client(db);
  const owner = await seedUser(db);
  const home = uuid();
  await sql(
    "insert into households(id,name,owner_id,time_zone) values ($1,'Maple',$2,'UTC')",
    [home, owner],
  );
  await login(owner);
  const statement = () =>
    rpc("cash_snapshot", home, { view: "statement", forecast: true });
  const month = (await statement()).today.slice(0, 7);
  const inside = {
    ...selection("expense", "2505"),
    date: shift(month, -1) + "-01",
  };
  const outside = {
    ...selection("expense", "9900"),
    date: shift(month, -4) + "-01",
  };
  const review = await rpc("import_matches", home, {
    candidates: [candidate(inside), candidate(outside)],
  });
  const command = confirmation(review, [inside, outside]);
  await rpc("confirm_import", home, command);
  const totals = async () =>
    (await statement()).forecast.months.map((entry) => entry.expensesCents);
  assert.deepEqual(await totals(), ["0", "0", "2505"]);

  // Replays and a second review of the same rows never count them again.
  assert.deepEqual(await rpc("confirm_import", home, command), {
    requestId: command.requestId,
    saved: 2,
    skipped: 0,
  });
  const second = await rpc("import_matches", home, {
    candidates: [candidate(inside)],
  });
  assert.equal(second.results[0].status, "imported");
  await assert.rejects(
    rpc("confirm_import", home, confirmation(second, [inside])),
    { code: "PT409" },
  );
  assert.deepEqual(await totals(), ["0", "0", "2505"]);
  assert.equal((await statement()).forecast.historyStart, outside.date);
});

test("a backup restored into a separate database reads identically", async (t) => {
  const db = await testDatabase(t);
  const { sql, login, rpc } = client(db);
  const owner = await seedUser(db);
  const home = uuid();
  await sql(
    "insert into households(id,name,owner_id,time_zone) values ($1,'Maple',$2,'UTC')",
    [home, owner],
  );
  await login(owner);
  const month = (
    await rpc("cash_snapshot", home, { view: "summary" })
  ).today.slice(0, 7);
  await sql("select create_expense($1,$2,$3,'Groceries','Market',$4)", [
    home,
    uuid(),
    shift(month, -1) + "-02",
    2505,
  ]);
  await rpc("set_expectation", home, {
    requestId: uuid(),
    month: shift(month, 1),
    cents: "200000",
    expectedVersion: 0,
  });
  const reads = async (target) => ({
    summary: await rpc("cash_snapshot", target, { view: "summary" }),
    statement: await rpc("cash_snapshot", target, {
      view: "statement",
      forecast: true,
    }),
  });
  const original = await reads(home);
  await db.exec("reset role");

  const backup = await db.dumpDataDir("gzip");
  const restored = new PGlite({ loadDataDir: backup });
  t.after(() => restored.close());
  const copy = client(restored);
  await copy.login(owner);
  assert.deepEqual(
    {
      summary: await copy.rpc("cash_snapshot", home, { view: "summary" }),
      statement: await copy.rpc("cash_snapshot", home, {
        view: "statement",
        forecast: true,
      }),
    },
    original,
  );
  // The restored copy enforces the same owner-only writes and versions.
  await assert.rejects(
    copy.rpc("set_expectation", home, {
      requestId: uuid(),
      month: shift(month, 1),
      cents: "1",
      expectedVersion: 0,
    }),
    { code: "PT409" },
  );
});
