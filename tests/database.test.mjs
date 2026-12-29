import assert from "node:assert/strict";
import { test } from "node:test";
import { seedUser, stagedDatabase } from "./database.mjs";

test("staged database rejects an unknown migration cutoff", async (t) => {
  await assert.rejects(stagedDatabase(t, "missing.sql"), /Unknown migration/);
});

test("staged database preserves seeded identities across remaining migrations", async (t) => {
  const { db, applyRemaining } = await stagedDatabase(
    t,
    "20261228000300_expense_ledger.sql",
  );
  const schema = async () =>
    (
      await db.query(`
      select to_regprocedure('public.monthly_totals(uuid,date)') is not null as ledger,
             to_regclass('private.invitations') is not null as invitations
    `)
    ).rows[0];
  assert.deepEqual(await schema(), { ledger: true, invitations: false });

  const owner = await seedUser(db);
  const pending = await seedUser(db, { verified: false });
  await db.query(
    "insert into households (name, owner_id) values ('Maple', $1)",
    [owner],
  );
  await applyRemaining();
  await applyRemaining();
  assert.deepEqual(await schema(), { ledger: true, invitations: true });
  const result = await db.query(`
    select id, email_confirmed_at is not null as verified
    from auth.users order by verified desc
  `);
  assert.deepEqual(result.rows, [
    { id: owner, verified: true },
    { id: pending, verified: false },
  ]);
  const home = await db.query("select owner_id from households");
  assert.deepEqual(home.rows, [{ owner_id: owner }]);
});
