import assert from "node:assert/strict";
import { test } from "node:test";
import { grantStepUp } from "./database.mjs";
import { uuid, vaultFixture } from "./vault-fixture.mjs";

// 003 T016: the US1 rows of the vault permission table, plus cross-household
// attempts that RLS alone could not stop.
const denied = { code: "42501" };

async function setup(t) {
  const f = await vaultFixture(t);
  const former = (await f.q("select gen_random_uuid() id"))[0].id;
  await f.q(
    "insert into auth.users(id,email,email_confirmed_at) values ($1,'former@example.test',now())",
    [former],
  );
  const unverified = (await f.q("select gen_random_uuid() id"))[0].id;
  await f.q(
    "insert into auth.users(id,email,email_confirmed_at) values ($1,'unverified@example.test',null)",
    [unverified],
  );
  await f.q("insert into household_members values ($1,$2),($1,$3)", [
    f.maple,
    former,
    unverified,
  ]);
  await grantStepUp(f.db, f.sam);
  await f.as(f.sam, "select remove_member($1,$2)", [f.maple, former]);
  const samVault = (
    await f.create(f.sam, { name: "Holiday", targetCents: "1000" })
  ).key;
  const alexVault = (
    await f.create(f.alex, { name: "Sofa", targetCents: "1000" })
  ).key;
  const birchVault = (
    await f.create(
      f.riley,
      { name: "Birch trip", targetCents: "1000" },
      f.birch,
    )
  ).key;
  return { ...f, former, unverified, samVault, alexVault, birchVault };
}

test("members read vaults, outsiders see nothing", async (t) => {
  const f = await setup(t);
  for (const user of [f.sam, f.alex]) {
    assert.equal((await f.vaults(user)).vaults.length, 2);
    assert.equal(
      (
        await f.as(user, "select * from goal_vaults where household_id=$1", [
          f.maple,
        ])
      ).length,
      2,
    );
  }
  for (const user of [f.stranger, f.former, f.unverified]) {
    assert.equal(await f.vaults(user), null);
    assert.equal(await f.vaults(user, { vault: f.samVault }), null);
    assert.deepEqual(
      await f.as(user, "select * from goal_vaults where household_id=$1", [
        f.maple,
      ]),
      [],
    );
    assert.deepEqual(await f.as(user, "select * from goal_vault_moves"), []);
    assert.deepEqual(
      await f.as(
        user,
        "select * from goal_vault_holdings where household_id=$1",
        [f.maple],
      ),
      [],
    );
    assert.deepEqual(
      await f.as(
        user,
        "select * from household_accounts where household_id=$1",
        [f.maple],
      ),
      [],
    );
    await assert.rejects(
      f.create(user, { name: "X", targetCents: "1" }),
      denied,
    );
    await assert.rejects(f.move(user, f.samVault, "in", "1"), denied);
  }
  // A foreign vault in your own household's snapshot looks like nothing at all.
  assert.equal(await f.vaults(f.sam, { vault: f.birchVault }), null);
});

test("owner and creator withdraw, edit and delete; other members only add", async (t) => {
  const f = await setup(t);
  await f.move(f.sam, f.samVault, "in", "500");
  await f.move(f.alex, f.samVault, "in", "300");
  await f.move(f.alex, f.alexVault, "in", "300");
  // Owner can withdraw from any vault, creators from their own.
  await f.move(f.sam, f.alexVault, "out", "100");
  await f.move(f.alex, f.alexVault, "out", "100");
  await assert.rejects(f.move(f.alex, f.samVault, "out", "100"), denied);

  const [sam] = await f.q("select version from goal_vaults where id=$1", [
    f.samVault,
  ]);
  const edit = (user, vault, version) =>
    f.rpc(user, "update_goal_vault", f.maple, {
      requestId: uuid(),
      vault,
      expectedVersion: version,
      targetCents: "2000",
    });
  await assert.rejects(edit(f.alex, f.samVault, sam.version), denied);
  await edit(f.sam, f.samVault, sam.version);

  // Members correct their own moves in, never someone else's or an out move
  // from a vault they may not withdraw from.
  const moves = await f.q(
    "select id, version, created_by, direction, goal_vault_id from goal_vault_moves",
  );
  const alexIn = moves.find(
    (m) => m.created_by === f.alex && m.goal_vault_id === f.samVault,
  );
  const samIn = moves.find(
    (m) => m.created_by === f.sam && m.goal_vault_id === f.samVault,
  );
  const change = (user, m) =>
    f.rpc(user, "update_goal_vault_move", f.maple, {
      requestId: uuid(),
      move: m.id,
      expectedVersion: m.version,
      date: f.today,
      amountCents: "250",
    });
  await change(f.alex, alexIn);
  await assert.rejects(change(f.alex, samIn), denied);
  await change(f.sam, { ...alexIn, version: alexIn.version + 1 });
  await assert.rejects(change(f.sam, { ...alexIn, version: alexIn.version }), {
    code: "PT409",
  });

  // Vaults with moves cannot be deleted. An empty one can, by its creator.
  const remove = async (user, vault) => {
    const [v] = await f.q("select version from goal_vaults where id=$1", [
      vault,
    ]);
    return f.rpc(user, "delete_goal_vault", f.maple, {
      requestId: uuid(),
      vault,
      expectedVersion: v.version,
    });
  };
  await assert.rejects(remove(f.sam, f.samVault), {
    code: "PT409",
    message: "vault_has_moves",
  });
  const empty = (await f.create(f.sam, { name: "Empty", targetCents: "1" }))
    .key;
  await assert.rejects(remove(f.alex, empty), denied);
  await remove(f.sam, empty);
  const flags = (await f.vaults(f.alex)).vaults.find(
    (v) => v.id === f.samVault,
  ).can;
  assert.deepEqual(flags, {
    moveIn: true,
    moveOut: false,
    payFrom: false,
    edit: false,
    close: false,
    reopen: false,
    delete: false,
  });
});

test("records never cross households, even for a dual member", async (t) => {
  const f = await setup(t);
  // Riley owns Birch. Naming a Maple vault in a Birch command finds nothing,
  // exactly like a random vault ID.
  const mixed = f.move(f.riley, f.samVault, "in", "1", { target: f.birch });
  const random = f.move(f.riley, uuid(), "in", "1", { target: f.birch });
  const [a, b] = await Promise.allSettled([mixed, random]);
  assert.equal(a.reason?.code, "PT409");
  assert.deepEqual(
    { code: a.reason.code, message: a.reason.message },
    { code: b.reason.code, message: b.reason.message },
  );

  // Reusing a Maple vault ID in Birch is not a conflict that reveals it.
  await f.rpc(f.riley, "create_goal_vault", f.birch, {
    requestId: uuid(),
    id: f.samVault,
    name: "Same id",
    category: "other",
    targetCents: "1",
  });

  // Even with every privilege, the schema refuses a move whose vault belongs
  // to another household.
  // Superuser acting as Sam: triggers pass, RLS is bypassed, the key refuses.
  await f.q(
    "select set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claim.session_id',$1,false)",
    [f.sam],
  );
  await assert.rejects(
    f.q(
      "insert into goal_vault_moves(id,household_id,goal_vault_id,direction,moved_on,amount_cents) values ($1,$2,$3,'in',current_date,1)",
      [uuid(), f.maple, f.birchVault],
    ),
    { code: "23503" },
  );
  // Clients have no write grants at all.
  await assert.rejects(
    f.as(
      f.sam,
      "insert into goal_vaults(id,household_id,name,category,target_cents,starting_on) values ($1,$2,'x','other',1,current_date)",
      [uuid(), f.maple],
    ),
    denied,
  );
  await assert.rejects(
    f.as(f.sam, "update goal_vault_moves set amount_cents=1"),
    denied,
  );
});
