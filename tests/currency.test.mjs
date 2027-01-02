import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { seedUser, stagedDatabase, testDatabase } from "./database.mjs";

// Spec 003: one fixed currency per household (data-model.md#schema-change).
const uuid = () => crypto.randomUUID();
// Upgrade from whatever migration precedes this feature's, so the test keeps
// working as other branches add migrations before it.
const migrations = readdirSync(
  new URL("../supabase/migrations/", import.meta.url),
)
  .filter((file) => file.endsWith(".sql"))
  .sort();
const lastBeforeCurrency =
  migrations[migrations.indexOf("20270102000100_household_currency.sql") - 1];

function helpers(db) {
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  async function login(id) {
    await db.exec("set role authenticated");
    await rows("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  }
  return { rows, login, reset: () => db.exec("reset role") };
}

async function households(db) {
  const { rows } = helpers(db);
  const owner = await seedUser(db);
  const member = await seedUser(db);
  const stranger = await seedUser(db);
  const home = uuid();
  await rows(
    "insert into households(id,name,owner_id,time_zone) values ($1,'Maple',$2,'UTC')",
    [home, owner],
  );
  await rows("insert into household_members values ($1,$2)", [home, member]);
  return { owner, member, stranger, home };
}

test("a household without a currency is USD and only USD or EUR are accepted", async (t) => {
  const db = await testDatabase(t);
  const { rows, login } = helpers(db);
  const { owner, home } = await households(db);
  assert.deepEqual(
    await rows("select currency::text from households where id=$1", [home]),
    [{ currency: "USD" }],
  );
  assert.deepEqual(
    (
      await rows(
        "select unnest(enum_range(null::public.household_currency))::text as value",
      )
    ).map((r) => r.value),
    ["USD", "EUR"],
  );
  await login(owner);
  const olive = uuid();
  await rows(
    "insert into households(id,name,time_zone,currency) values ($1,'Olive','Europe/Rome','EUR')",
    [olive],
  );
  assert.deepEqual(
    await rows("select currency::text from households where id=$1", [olive]),
    [{ currency: "EUR" }],
  );
  await assert.rejects(
    rows(
      "insert into households(name,time_zone,currency) values ('Pound','UTC','GBP')",
    ),
    { code: "22P02" },
  );
  await assert.rejects(
    rows(
      "insert into households(name,time_zone,currency) values ('Empty','UTC',null)",
    ),
    { code: "23502" },
  );
});

test("members read the currency through RLS and strangers see no household", async (t) => {
  const db = await testDatabase(t);
  const { rows, login } = helpers(db);
  const { member, stranger, home } = await households(db);
  await login(member);
  assert.deepEqual(
    await rows("select currency::text from households where id=$1", [home]),
    [{ currency: "USD" }],
  );
  await login(stranger);
  assert.deepEqual(
    await rows("select currency from households where id=$1", [home]),
    [],
  );
});

test("no path can change a household currency", async (t) => {
  const db = await testDatabase(t);
  const { rows, login, reset } = helpers(db);
  const { owner, member, home } = await households(db);
  const change = () =>
    rows("update households set currency='EUR' where id=$1", [home]);

  // Owners and members have no update grant on households at all.
  for (const actor of [owner, member]) {
    await login(actor);
    await assert.rejects(change(), { code: "42501" });
  }

  // The service role (a superuser here) is stopped by the trigger.
  await reset();
  await assert.rejects(change(), {
    code: "23514",
    message: "Household currency cannot change",
  });

  // So is security-definer code running for an owner.
  await rows(`create function public.test_change_currency(target uuid)
    returns void language sql security definer set search_path = '' as $$
      update public.households set currency = 'EUR' where id = target
    $$`);
  await rows(
    "grant execute on function public.test_change_currency(uuid) to authenticated",
  );
  await login(owner);
  await assert.rejects(rows("select public.test_change_currency($1)", [home]), {
    code: "23514",
  });

  // Unrelated updates and a no-op assignment still work for privileged code.
  await reset();
  await rows(
    "update households set name='Maple Leaf', currency=currency where id=$1",
    [home],
  );
  assert.deepEqual(
    await rows("select name,currency::text from households where id=$1", [
      home,
    ]),
    [{ name: "Maple Leaf", currency: "USD" }],
  );

  // Callers cannot invoke the trigger function directly.
  await login(owner);
  await assert.rejects(rows("select private.keep_household_currency()"), {
    code: "42501",
  });
});

test("populated upgrade reads existing households as USD with identical figures", async (t) => {
  const { db, applyRemaining } = await stagedDatabase(t, lastBeforeCurrency);
  const { rows, login, reset } = helpers(db);
  const owner = await seedUser(db);
  const [maple, cedar] = [uuid(), uuid()];
  await rows(
    "insert into households(id,name,owner_id,time_zone) values ($1,'Maple',$3,'UTC'),($2,'Cedar',$3,'Europe/Rome')",
    [maple, cedar, owner],
  );
  await rows(
    "insert into budgets values ($1,'2024-04-01','Groceries',70000),($1,'2024-04-01','Transport',40000),($2,'2024-04-01','Other',1)",
    [maple, cedar],
  );
  await login(owner);
  for (const [day, cents] of [
    ["2024-04-01", 2505],
    ["2024-04-10", 4000],
  ])
    await rows("select create_expense($1,$2,$3,'Groceries','Market',$4)", [
      maple,
      uuid(),
      day,
      cents,
    ]);
  await reset();
  await rows(
    "insert into account_openings(household_id,effective_on,amount_cents) values ($1,'2024-04-01',50000)",
    [maple],
  );
  await rows(
    "insert into income_payments(id,household_id,received_on,kind,amount_cents) values ($1,$2,'2024-04-05','salary',200000)",
    [uuid(), maple],
  );

  const figures = async () => {
    await login(owner);
    const result = {
      households: await rows(
        "select id,name,owner_id,time_zone from households order by id",
      ),
      categories: await rows(
        "select * from monthly_category_totals($1,'2024-04-01') order by category",
        [maple],
      ),
      totals: await rows("select * from monthly_totals($1,'2024-04-01')", [
        maple,
      ]),
      statement: (
        await rows("select public.cash_snapshot($1,$2::jsonb) as s", [
          maple,
          { view: "statement", month: "2024-04", page: 1 },
        ])
      )[0].s,
    };
    await reset();
    return result;
  };
  const before = await figures();
  assert.equal(before.categories.length, 5);
  await applyRemaining();
  assert.deepEqual(await figures(), before);
  assert.deepEqual(
    await rows("select currency::text from households order by id"),
    [{ currency: "USD" }, { currency: "USD" }],
  );
});
