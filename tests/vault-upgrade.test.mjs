import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { test } from "node:test";
import { seedUser, stagedDatabase } from "./database.mjs";

// 003 T054 (embedded part): apply the 003 migrations to a populated 002
// database. Every read the 002 build makes stays identical, its writes keep
// working, and grants change only for 003 objects. The one deliberate
// removal is client access to `redeem_invitation` (v1), which bypasses the
// invitation throttle; see release.md.
const last002 = "20261229001000_forecast_opt_in.sql";

function client(db) {
  const sql = async (query, params = []) =>
    (await db.query(query, params)).rows;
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

const grants = (sql) =>
  sql(`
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

test("populated 002 upgrade keeps every 002 read, write and grant", async (t) => {
  const { db, applyRemaining } = await stagedDatabase(t, last002);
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
  for (const [date, cents] of [
    ["2024-03-31", 1000],
    ["2024-04-01", 2505],
    [today, 4200],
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
  await rpc("set_expectation", home, {
    requestId: uuid(),
    month,
    cents: "200000",
    expectedVersion: 0,
  });
  await login(member);
  await rpc("create_income", home, {
    requestId: uuid(),
    id: uuid(),
    date: "2024-04-08",
    kind: "extra",
    cents: "15000",
  });

  // Exactly what the 002 build asks for: no vault opt-in.
  const reads = async (actor) => {
    await login(actor);
    return {
      summary: await rpc("cash_snapshot", home, { view: "summary" }),
      april: await rpc("cash_snapshot", home, {
        view: "statement",
        month: "2024-04",
        forecast: true,
      }),
      current: await rpc("cash_snapshot", home, {
        view: "statement",
        forecast: true,
      }),
      plain: await rpc("cash_snapshot", home, { view: "statement" }),
      totals: await sql("select * from monthly_totals($1,'2024-04-01')", [
        home,
      ]),
      categories: await sql(
        "select * from monthly_category_totals($1,'2024-04-01') order by category",
        [home],
      ),
      households: await sql("select * from households order by id"),
    };
  };
  const before = { owner: await reads(owner), member: await reads(member) };
  await login(owner);
  const previewBefore = await rpc("preview_opening", home, {
    date: "2024-04-02",
    cents: "1",
  });
  await db.exec("reset role");
  const grantsBefore = await grants(sql);
  await applyRemaining();
  const grantsAfter = await grants(sql);

  const key = (g) => [g.kind, g.name, g.grantee, g.privilege_type].join(" ");
  assert.deepEqual(
    grantsBefore
      .filter((g) => !grantsAfter.some((a) => key(a) === key(g)))
      .map(key),
    ["function public.redeem_invitation authenticated EXECUTE"],
  );
  const added = grantsAfter
    .filter((g) => !grantsBefore.some((b) => key(b) === key(g)))
    .map((g) => g.name);
  assert.ok(added.length > 0);
  // Only 003 objects, plus the new link column on purchases.
  const objects003 =
    /^public\.(goal_vault\w*|household_accounts|expenses\.goal_vault_id|record_denial|create_goal_vault|update_goal_vault|move_goal_vault|delete_goal_vault\w*|update_goal_vault_move|close_goal_vault|reopen_goal_vault|vault_snapshot|create_purchase|update_purchase|redeem_invitation_v2|record_invitation_failure|request_step_up|verify_step_up|cancel_undelivered_invitation|refuse_invitation|leave_household|offer_ownership|cancel_ownership|decline_ownership|accept_ownership|household_activity|record_sessions_signed_out|my_ownership_offers)(\.\w+)?$|^private\.(session_active)$/;
  for (const name of added) assert.match(name, objects003);

  // Every 002 read is identical for owner and member.
  assert.deepEqual(
    { owner: await reads(owner), member: await reads(member) },
    before,
  );
  await login(owner);
  assert.deepEqual(
    await rpc("preview_opening", home, { date: "2024-04-02", cents: "1" }),
    previewBefore,
  );

  // 002 writes keep working on the new schema.
  await login(member);
  await sql("select create_expense($1,$2,$3,'Groceries','Bus',4000)", [
    home,
    uuid(),
    today,
  ]);
  await rpc("create_income", home, {
    requestId: uuid(),
    id: uuid(),
    date: today,
    kind: "salary",
    cents: "1000",
  });
  await login(owner);
  const { expectations } = (
    await rpc("cash_snapshot", home, { view: "statement", forecast: true })
  ).forecast;
  await rpc("set_expectation", home, {
    requestId: uuid(),
    month,
    cents: "210000",
    expectedVersion: expectations.current.version,
  });
  const after = await rpc("cash_snapshot", home, { view: "summary" });
  assert.equal(
    BigInt(after.cashCents) - BigInt(before.owner.summary.cashCents),
    -3000n,
  );
});
