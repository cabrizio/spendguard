import { test } from "node:test";
import assert from "node:assert/strict";
import { actAs, seedUser, testDatabase } from "./database.mjs";

// 004 data-model.md#publicinvitee_is_approvedtarget-uuid-recipient-text-returns-boolean
// FR-010: an approved address is an existing Auth user who isn't banned.
test("invitee_is_approved", async (t) => {
  const db = await testDatabase(t);
  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const owner = await seedUser(db);
  const member = await seedUser(db);
  const former = await seedUser(db);
  const stranger = await seedUser(db);
  const approved = await seedUser(db);
  const banned = await seedUser(db);
  const unbanned = await seedUser(db);
  const home = crypto.randomUUID();
  await q("insert into households(id,name,owner_id) values ($1,'Maple',$2)", [
    home,
    owner,
  ]);
  await q("insert into household_members values ($1,$2),($1,$3)", [
    home,
    member,
    former,
  ]);
  await q("delete from household_members where user_id = $1", [former]);
  await q(
    "update auth.users set banned_until = now() + interval '100 years' where id = $1",
    [banned],
  );
  await q(
    "update auth.users set banned_until = now() - interval '1 day' where id = $1",
    [unbanned],
  );
  // Read addresses as the test superuser, before acting as any caller.
  const emails = new Map(
    (await q("select id, email from auth.users")).map((r) => [r.id, r.email]),
  );
  const email = async (id) => emails.get(id);
  const check = (recipient) =>
    q("select public.invitee_is_approved($1, $2) as ok", [
      home,
      recipient,
    ]).then((r) => r[0].ok);

  await t.test(
    "owner learns only whether the address is approved",
    async () => {
      await actAs(db, owner);
      assert.equal(await check(await email(approved)), true);
      assert.equal(await check((await email(approved)).toUpperCase()), true);
      assert.equal(await check(`  ${await email(approved)} `), true);
      assert.equal(await check("nobody@example.test"), false);
      assert.equal(await check(await email(banned)), false);
      assert.equal(await check(await email(unbanned)), true);
      await db.exec("reset role");
    },
  );

  for (const [label, who] of [
    ["member who isn't the owner", member],
    ["former member", former],
    ["stranger", stranger],
  ])
    await t.test(`${label} is denied`, async () => {
      await actAs(db, who);
      await assert.rejects(
        check(await email(approved)),
        (e) => e.code === "42501",
      );
      await db.exec("reset role");
    });

  await t.test("anonymous callers can't execute it", async () => {
    await db.exec("set role anon");
    await assert.rejects(check("a@example.test"), /permission denied/);
    await db.exec("reset role");
  });
});
