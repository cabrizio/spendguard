import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { test } from "node:test";
import { actAs, grantStepUp, seedUser, testDatabase } from "../database.mjs";
import { functionSql, functions, tableSql, tables } from "./entry-points.mjs";

// 003 T008: drive every database entry point in the manifest as each persona,
// with real IDs from the victim household, and compare with a random ID.
// The victim and the persona's own household must be unchanged afterwards.
const uuid = () => crypto.randomUUID();

async function setup(t) {
  const db = await testDatabase(t);
  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const owner = await seedUser(db);
  const member = await seedUser(db);
  const former = await seedUser(db);
  const revoked = await seedUser(db);
  const unverified = await seedUser(db, { verified: false });
  const stranger = await seedUser(db);
  const dual = await seedUser(db);
  const maple = uuid();
  const birch = uuid();
  await q(
    "insert into households(id,name,owner_id) values ($1,'Maple',$2),($3,'Birch',$4)",
    [maple, owner, birch, dual],
  );
  await q(
    "insert into household_members values ($1,$2),($1,$3),($1,$4),($1,$5),($1,$6)",
    [maple, member, former, revoked, unverified, dual],
  );

  await grantStepUp(db, owner);
  // Seed Maple through its normal entry points as the owner.
  const expense = uuid();
  const income = uuid();
  const token = randomBytes(32).toString("hex");
  await actAs(db, owner);
  await q(
    "select create_expense($1,$2,'2000-01-04','Groceries','Market',2505)",
    [maple, expense],
  );
  await q("select create_income($1,$2)", [
    maple,
    {
      requestId: uuid(),
      id: income,
      date: "2000-01-05",
      kind: "salary",
      cents: "200000",
    },
  ]);
  await q(
    "insert into budgets(household_id,month,category,limit_cents) values ($1,'2000-01-01','Groceries',70000)",
    [maple],
  );
  await q("select set_expectation($1,$2)", [
    maple,
    {
      requestId: uuid(),
      month: "2000-02",
      cents: "180000",
      expectedVersion: 0,
    },
  ]);
  const [{ invitation }] = await q(
    "select issue_invitation($1,'guest@example.test',$2) as invitation",
    [maple, createHash("sha256").update(token).digest("hex")],
  );
  const vault = uuid();
  const move = uuid();
  await q("select create_goal_vault($1,$2)", [
    maple,
    {
      requestId: uuid(),
      id: vault,
      name: "Holiday",
      category: "holiday",
      targetCents: "120000",
    },
  ]);
  await q("select move_goal_vault($1,$2)", [
    maple,
    {
      requestId: uuid(),
      id: move,
      vault,
      direction: "in",
      date: "2000-01-09",
      amountCents: "30000",
    },
  ]);
  await q("select remove_member($1,$2)", [maple, former]);
  await db.exec("reset role");
  await q("delete from auth.sessions where user_id=$1", [revoked]);

  const ids = {
    household: maple,
    owner,
    expense,
    income,
    invitation,
    invitationToken: token,
    member,
    vault,
    move,
  };
  const random = () => ({
    household: uuid(),
    owner: uuid(),
    expense: uuid(),
    income: uuid(),
    invitation: uuid(),
    invitationToken: randomBytes(32).toString("hex"),
    member: uuid(),
    vault: uuid(),
    move: uuid(),
  });

  // Everything a persona could change in either household.
  async function fingerprint() {
    return q(
      `select h.id, h.name, h.owner_id, s.revision, s.last_order,
        (select count(*) || ':' || coalesce(sum(amount_cents),0) || ':' || coalesce(sum(version),0) from expenses where household_id=h.id) e,
        (select count(*) || ':' || coalesce(sum(amount_cents),0) || ':' || coalesce(sum(version),0) from income_payments where household_id=h.id) i,
        (select count(*) || ':' || coalesce(sum(limit_cents),0) from budgets where household_id=h.id) b,
        (select string_agg(user_id::text, ',' order by user_id) from household_members where household_id=h.id) m,
        (select count(*) || ':' || count(revoked_at) || ':' || count(consumed_at) from private.invitations where household_id=h.id) v,
        (select count(*) from account_openings where household_id=h.id) o,
        (select count(*) || ':' || coalesce(sum(amount_cents),0) || ':' || coalesce(sum(version),0) from salary_expectations where household_id=h.id) x,
        (select count(*) || ':' || coalesce(sum(target_cents),0) || ':' || coalesce(sum(version),0) from goal_vaults where household_id=h.id) gv,
        (select count(*) || ':' || coalesce(sum(amount_cents),0) || ':' || coalesce(sum(version),0) from goal_vault_moves where household_id=h.id) gm
       from households h join cash_state s on s.household_id=h.id
       where h.id = any($1) order by h.id`,
      [[maple, birch]],
    );
  }
  const baseline = await fingerprint();
  const households = async () =>
    (await q("select count(*)::int n from households"))[0].n;
  const householdCount = await households();

  async function run(actor, [sql, args]) {
    await db.exec("begin");
    await actAs(db, actor);
    await db.exec("savepoint probe");
    let result;
    try {
      const r = await db.query(sql, args);
      result = { rows: r.rows, affected: r.affectedRows ?? 0 };
    } catch (error) {
      await db.exec("rollback to savepoint probe");
      result = { code: error.code };
    }
    await db.exec("reset role");
    const after = await fingerprint();
    const count = await households();
    await db.exec("rollback");
    return { result, after, count };
  }

  return {
    personas: { stranger, former, unverified, revoked },
    dual,
    birch,
    ids,
    random,
    baseline,
    householdCount,
    run,
  };
}

// Nothing about the victim may come back: an error, no rows, nulls or zeros.
function revealsNothing(result) {
  if (result.code) return true;
  if (result.affected > 0 && result.rows.length === 0) return false;
  return result.rows.every((row) =>
    Object.values(row).every(
      (v) =>
        v === null ||
        v === "0" ||
        v === 0 ||
        v === false ||
        v === "" ||
        // Invitation redemption answers every failure with the same status.
        (typeof v === "object" &&
          ["failed", "blocked"].includes(v.status) &&
          Object.keys(v).every((k) => ["status", "retryAt"].includes(k))),
    ),
  );
}

test("every database entry denies strangers, former, unverified and revoked members exactly like a random ID", async (t) => {
  const ctx = await setup(t);
  const probes = [
    ...Object.entries(functions)
      .filter(([, f]) => !f.exempt)
      .map(([name, f]) => [name, (ctx) => functionSql(name, f.args(ctx))]),
    ...Object.entries(tables)
      .filter(([, e]) => !e.exempt)
      .flatMap(([name, e]) =>
        ["select", "insert", "update", "delete"]
          .filter((p) => e[p])
          .map((p) => [`${name} ${p}`, (ctx) => tableSql(name, p, e[p](ctx))]),
      ),
  ];
  for (const [persona, actor] of Object.entries(ctx.personas)) {
    for (const [name, probe] of probes) {
      const label = `${name} as ${persona}`;
      const victim = await ctx.run(
        actor,
        probe({ target: ctx.ids.household, ids: ctx.ids }),
      );
      const randomIds = ctx.random();
      const control = await ctx.run(
        actor,
        probe({ target: randomIds.household, ids: randomIds }),
      );
      assert.deepEqual(victim.result, control.result, label);
      assert.ok(revealsNothing(victim.result), label);
      assert.deepEqual(victim.after, ctx.baseline, label);
      assert.equal(victim.count, ctx.householdCount, label);
    }
  }
});

test("a dual member cannot mix records from one household into another", async (t) => {
  const ctx = await setup(t);
  for (const [name, f] of Object.entries(functions)) {
    if (f.exempt || !f.mixes) continue;
    const mixed = await ctx.run(
      ctx.dual,
      functionSql(name, f.args({ target: ctx.birch, ids: ctx.ids })),
    );
    const control = await ctx.run(
      ctx.dual,
      functionSql(name, f.args({ target: ctx.birch, ids: ctx.random() })),
    );
    assert.deepEqual(mixed.result, control.result, name);
    assert.ok(revealsNothing(mixed.result), name);
    assert.deepEqual(mixed.after, ctx.baseline, name);
  }
});

// Positive control: the same probes do reach the victim for a real member, so
// the parity checks above would fail if a persona were wrongly let in.
test("read probes return victim data to a current member", async (t) => {
  const ctx = await setup(t);
  const snapshot = "public.cash_snapshot(target uuid, query jsonb)";
  const reads = [
    (c) => functionSql(snapshot, functions[snapshot].args(c)),
    ...[
      "public.households",
      "public.expenses",
      "public.income_payments",
      "public.salary_expectations",
      "public.budgets",
      "public.goal_vaults",
      "public.goal_vault_holdings",
    ].map((t) => (c) => tableSql(t, "select", tables[t].select(c))),
  ];
  for (const probe of reads) {
    const member = await ctx.run(
      ctx.ids.member,
      probe({ target: ctx.ids.household, ids: ctx.ids }),
    );
    assert.equal(member.result.code, undefined);
    assert.equal(revealsNothing(member.result), false);
  }
});
