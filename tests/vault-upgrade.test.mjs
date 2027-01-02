import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { actAs, grantStepUp, seedUser, stagedDatabase } from "./database.mjs";
import { uuid as newId, vaultFixture } from "./vault-fixture.mjs";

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
  // Only 003 objects, plus the new link column on purchases. Later
  // migrations also run here: the household currency column inherits the
  // table's existing select and insert grants, and 004 adds health_check
  // (anon and authenticated) and invitee_is_approved (authenticated).
  const objects003 =
    /^public\.(health_check|invitee_is_approved)$|^public\.households\.currency$|^public\.(goal_vault\w*|household_accounts|expenses\.goal_vault_id|record_denial|create_goal_vault|update_goal_vault|move_goal_vault|delete_goal_vault\w*|update_goal_vault_move|close_goal_vault|reopen_goal_vault|vault_snapshot|create_purchase|update_purchase|redeem_invitation_v2|record_invitation_failure|request_step_up|verify_step_up|cancel_undelivered_invitation|refuse_invitation|leave_household|offer_ownership|cancel_ownership|decline_ownership|accept_ownership|household_activity|record_sessions_signed_out|my_ownership_offers)(\.\w+)?$|^private\.(session_active)$/;
  for (const name of added) assert.match(name, objects003);

  // Every 002 read is identical for owner and member. Spec 003's later
  // currency migration adds one column, and existing households read as USD.
  const upgraded = async (actor) => {
    const result = await reads(actor);
    for (const row of result.households) {
      assert.equal(row.currency, "USD");
      delete row.currency;
    }
    return result;
  };
  assert.deepEqual(
    { owner: await upgraded(owner), member: await upgraded(member) },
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

// T054: a backup of a populated 003 database restores elsewhere with
// identical figures, the same queued emails and the same permissions.
test("a 003 backup restored into a separate database reads identically", async (t) => {
  const f = await vaultFixture(t);
  const uuid = newId;
  const holiday = (
    await f.create(f.sam, { name: "Holiday", targetCents: "120000" })
  ).key;
  const sofa = (await f.create(f.alex, { name: "Sofa", targetCents: "50000" }))
    .key;
  const moveIn = {
    requestId: uuid(),
    id: uuid(),
    vault: holiday,
    direction: "in",
    date: f.today,
    amountCents: "40000",
  };
  await f.rpc(f.sam, "move_goal_vault", f.maple, moveIn);
  await f.move(f.alex, sofa, "in", "10000");
  await f.rpc(f.sam, "create_purchase", f.maple, {
    requestId: uuid(),
    id: uuid(),
    date: f.today,
    category: "Leisure",
    payee: "Flights",
    amountCents: "15000",
    vault: holiday,
  });
  const [{ version }] = await f.q(
    "select version from goal_vaults where id=$1",
    [sofa],
  );
  await f.rpc(f.sam, "close_goal_vault", f.maple, {
    requestId: uuid(),
    vault: sofa,
    expectedVersion: version,
    disposition: "returned",
    holdingCents: "10000",
  });
  await grantStepUp(f.db, f.sam);
  await f.as(f.sam, "select remove_member($1,$2)", [f.maple, f.alex]);

  const reads = async (db) => {
    const as = async (sql, args) => {
      await actAs(db, f.sam);
      try {
        return (await db.query(sql, args)).rows[0].r;
      } finally {
        await db.exec("reset role");
      }
    };
    return {
      vaults: await as("select vault_snapshot($1,$2) r", [f.maple, {}]),
      detail: await as("select vault_snapshot($1,$2) r", [
        f.maple,
        { vault: holiday },
      ]),
      cash: await as("select cash_snapshot($1,$2) r", [
        f.maple,
        { view: "statement", forecast: true, vaults: true },
      ]),
      activity: await as("select household_activity($1) r", [f.maple]),
      outbox: (
        await db.query(
          "select kind, recipient_user_id, params from private.mail_outbox order by id",
        )
      ).rows,
    };
  };
  const original = await reads(f.db);
  assert.ok(original.outbox.length > 0);

  const restored = new PGlite({ loadDataDir: await f.db.dumpDataDir("gzip") });
  t.after(() => restored.close());
  assert.deepEqual(await reads(restored), original);

  // The copy replays retries and enforces the same permissions.
  await actAs(restored, f.sam);
  try {
    const { rows } = await restored.query("select move_goal_vault($1,$2) r", [
      f.maple,
      moveIn,
    ]);
    assert.equal(rows[0].r.key, moveIn.id);
  } finally {
    await restored.exec("reset role");
  }
  // Alex was removed before the backup and still reads nothing.
  await actAs(restored, f.alex);
  try {
    const { rows } = await restored.query("select vault_snapshot($1,$2) r", [
      f.maple,
      {},
    ]);
    assert.equal(rows[0].r, null);
  } finally {
    await restored.exec("reset role");
  }
});
