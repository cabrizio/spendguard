import assert from "node:assert/strict";
import { test } from "node:test";
import { uuid, vaultFixture } from "./vault-fixture.mjs";

// 003 T015: US1 figures to the cent, invariants, replay and conflicts.
const conflict = (reason) => ({ code: "PT409", message: reason });

test("US1 scenarios 1–5: create, move in, starting amount and move out", async (t) => {
  const f = await vaultFixture(t);
  const holiday = await f.create(f.sam, {
    name: "Summer holiday",
    targetCents: "120000",
    targetOn: "2099-07-31",
  });
  let snap = await f.vaults(f.sam);
  assert.equal(snap.accountCents, "258495");
  assert.equal(snap.savedCents, "0");
  assert.equal(snap.vaults[0].holdingCents, "0");

  await f.move(f.sam, holiday.key, "in", "30000");
  snap = await f.vaults(f.sam);
  assert.deepEqual(
    [snap.accountCents, snap.savedCents, snap.combinedCents],
    ["228495", "30000", "258495"],
  );
  const statement = (await f.cash(f.sam)).statement;
  const transfer = statement.rows.find((r) => r.kind === "transfer");
  assert.equal(transfer.vaultName, "Summer holiday");
  assert.equal(transfer.direction, "in");
  assert.equal(transfer.changeCents, "-30000");
  assert.equal(transfer.runningCents, "228495");
  assert.deepEqual(
    [statement.incomeCents, statement.expensesCents],
    ["0", "0"],
  );
  assert.equal((await f.cash(f.sam)).savedCents, "30000");

  const sofa = await f.create(f.alex, {
    name: "New sofa",
    category: "home",
    targetCents: "80000",
  });
  await f.move(f.alex, sofa.key, "in", "15000");
  await f.create(f.sam, {
    name: "New car",
    category: "car",
    targetCents: "1200000",
    startingCents: "500000",
  });
  snap = await f.vaults(f.sam);
  assert.deepEqual([snap.accountCents, snap.savedCents], ["213495", "545000"]);
  // A starting amount never reaches the statement.
  assert.equal(
    (await f.cash(f.sam)).statement.rows.filter((r) => r.kind === "transfer")
      .length,
    2,
  );

  await f.move(f.sam, holiday.key, "out", "10000");
  snap = await f.vaults(f.sam);
  assert.deepEqual([snap.accountCents, snap.savedCents], ["223495", "535000"]);
  const detail = await f.vaults(f.sam, { vault: holiday.key });
  assert.deepEqual(
    detail.detail.rows.map((r) => [
      r.direction,
      r.amountCents,
      r.holdingAfterCents,
    ]),
    [
      ["in", "30000", "30000"],
      ["out", "10000", "20000"],
    ],
  );
  const car = snap.vaults.find((v) => v.name === "New car");
  const carDetail = await f.vaults(f.sam, { vault: car.id });
  assert.equal(carDetail.detail.rows[0].kind, "starting");
});

test("US1 scenarios 6–8: permissions, account cap and replay", async (t) => {
  const f = await vaultFixture(t);
  const holiday = await f.create(f.sam, {
    name: "Summer holiday",
    targetCents: "120000",
  });
  const sofa = await f.create(f.alex, {
    name: "New sofa",
    targetCents: "80000",
  });
  await f.move(f.sam, holiday.key, "in", "30000");
  await f.move(f.alex, sofa.key, "in", "15000");
  await assert.rejects(f.move(f.alex, holiday.key, "out", "100"), {
    code: "42501",
  });
  await f.move(f.alex, sofa.key, "out", "100");
  await f.move(f.alex, holiday.key, "in", "100");

  const account = (await f.vaults(f.sam)).accountCents;
  await assert.rejects(
    f.move(f.sam, holiday.key, "in", "250000"),
    (e) =>
      e.code === "PT409" &&
      e.message === "exceeds_account" &&
      e.detail === account,
  );
  await assert.rejects(
    f.move(f.sam, holiday.key, "out", "999999"),
    (e) =>
      e.code === "PT409" &&
      e.message === "exceeds_holding" &&
      e.detail === "30100",
  );

  const command = {
    requestId: uuid(),
    id: uuid(),
    vault: holiday.key,
    direction: "in",
    date: f.today,
    amountCents: "500",
  };
  const first = await f.rpc(f.sam, "move_goal_vault", f.maple, command);
  const again = await f.rpc(f.sam, "move_goal_vault", f.maple, command);
  assert.deepEqual(again, first);
  await assert.rejects(
    f.rpc(f.sam, "move_goal_vault", f.maple, {
      ...command,
      amountCents: "501",
    }),
    { code: "PT409" },
  );
  await f.move(f.sam, holiday.key, "in", "500");
  const moves = await f.q(
    "select amount_cents from goal_vault_moves where goal_vault_id=$1 and amount_cents=500",
    [holiday.key],
  );
  assert.equal(moves.length, 2);
});

test("dates, names, limits and validation", async (t) => {
  const f = await vaultFixture(t);
  const v = await f.create(f.sam, { name: "  Trip  ", targetCents: "100" });
  assert.equal((await f.vaults(f.sam)).vaults[0].name, "Trip");
  await assert.rejects(
    f.create(f.alex, { name: "trip", targetCents: "100" }),
    conflict("name_taken"),
  );
  for (const bad of [
    { date: "2000-01-01" }, // before the explicit opening (cash start)
    { date: "2999-01-01" }, // future
  ])
    await assert.rejects(f.move(f.sam, v.key, "in", "100", bad), {
      code: "PT400",
    });
  for (const fields of [
    { name: "", targetCents: "100" },
    { name: "x".repeat(61), targetCents: "100" },
    { name: "Zero", targetCents: "0" },
    { name: "Cents", targetCents: "1.5" },
    { name: "Past", targetCents: "100", targetOn: "2000-01-01" },
    { name: "Bad", targetCents: "100", category: "yacht" },
    { name: "Extra", targetCents: "100", role: "owner" },
  ])
    await assert.rejects(f.create(f.sam, fields), { code: "PT400" });
  for (let i = 1; i < 20; i++)
    await f.create(f.sam, { name: `Goal ${i}`, targetCents: "100" });
  await assert.rejects(
    f.create(f.sam, { name: "One more", targetCents: "100" }),
    conflict("limit_reached"),
  );
});

test("moves dated before the opening are rejected, after it they count", async (t) => {
  const f = await vaultFixture(t);
  const v = await f.create(f.sam, { name: "Trip", targetCents: "100" });
  await assert.rejects(
    f.move(f.sam, v.key, "in", "100", { date: "1999-12-31" }),
    { code: "PT400" },
  );
  await f.move(f.sam, v.key, "in", "100", { date: f.today });
  assert.equal((await f.vaults(f.sam)).accountCents, "258395");
});

test("households without vaults read exactly as before", async (t) => {
  const f = await vaultFixture(t);
  const snap = await f.cash(f.sam);
  assert.equal(snap.cashCents, "258495");
  assert.equal(snap.savedCents, "0");
  assert.equal(snap.combinedCents, "258495");
  assert.deepEqual(snap.statement.rows, []);
  // Builds before 003 do not opt in and read the exact 002 shape, so they
  // stay a safe rollback target.
  for (const view of ["summary", "statement"]) {
    const plain = await f.cash(f.sam, { view });
    const opted = await f.cash(f.sam, { view, vaults: true });
    assert.equal("savedCents" in plain || "combinedCents" in plain, false);
    const { savedCents, combinedCents, ...rest } = opted;
    assert.deepEqual([savedCents, combinedCents], ["0", "258495"]);
    assert.deepEqual(rest, plain);
  }
  for (const vaults of [false, 1, "true", null])
    await assert.rejects(f.cash(f.sam, { view: "summary", vaults }), {
      code: "PT400",
    });
});

// SC-002: a seeded random sequence. After every step each holding equals its
// starting amount plus moves in minus moves out, and the account plus all
// holdings equals the 002 account total plus all starting amounts.
test("seeded sequence of 500 steps keeps every balance invariant", async (t) => {
  const f = await vaultFixture(t);
  let seed = Number(process.env.VAULT_SEED ?? 20261231);
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
  const pick = (list) => list[Math.floor(random() * list.length)];
  const actors = [f.sam, f.alex];
  const sent = [];
  for (let step = 0; step < 500; step++) {
    const ids = (
      await f.q("select id from goal_vaults where household_id=$1", [f.maple])
    ).map((r) => r.id);
    const moves = await f.q(
      "select id, version from goal_vault_moves where household_id=$1",
      [f.maple],
    );
    const actor = pick(actors);
    const cents = String(1 + Math.floor(random() * 5000));
    const action =
      ids.length < 2
        ? "create"
        : pick(
            ids.length >= 8
              ? [
                  "in",
                  "in",
                  "out",
                  "update",
                  "delete",
                  "starting",
                  "replay",
                  "income",
                  "expense",
                ]
              : [
                  "create",
                  "in",
                  "in",
                  "out",
                  "update",
                  "delete",
                  "starting",
                  "replay",
                  "income",
                  "expense",
                ],
          );
    try {
      if (action === "create")
        await f.create(actor, {
          name: `V${step}`,
          targetCents: "100000",
          startingCents: pick(["0", cents]),
        });
      else if (action === "in" || action === "out") {
        const command = {
          requestId: uuid(),
          id: uuid(),
          vault: pick(ids),
          direction: action,
          date: f.today,
          amountCents: cents,
        };
        sent.push([actor, command]);
        await f.rpc(actor, "move_goal_vault", f.maple, command);
      } else if (action === "replay" && sent.length) {
        const [who, command] = pick(sent);
        await f.rpc(who, "move_goal_vault", f.maple, command);
      } else if (action === "update" && moves.length) {
        const m = pick(moves);
        await f.rpc(actor, "update_goal_vault_move", f.maple, {
          requestId: uuid(),
          move: m.id,
          expectedVersion: m.version,
          date: f.today,
          amountCents: cents,
        });
      } else if (action === "delete" && moves.length) {
        const m = pick(moves);
        await f.rpc(actor, "delete_goal_vault_move", f.maple, {
          requestId: uuid(),
          move: m.id,
          expectedVersion: m.version,
        });
      } else if (action === "starting") {
        const [v] = await f.q(
          "select id, version from goal_vaults where id=$1",
          [pick(ids)],
        );
        await f.rpc(actor, "update_goal_vault", f.maple, {
          requestId: uuid(),
          vault: v.id,
          expectedVersion: v.version,
          startingCents: cents,
        });
      } else if (action === "income")
        await f.rpc(actor, "create_income", f.maple, {
          requestId: uuid(),
          id: uuid(),
          date: f.today,
          kind: "extra",
          cents,
        });
      else if (action === "expense")
        await f.as(
          actor,
          "select create_expense($1,$2,$3,'Groceries','Market',$4)",
          [f.maple, uuid(), f.today, Number(cents)],
        );
    } catch (error) {
      assert.ok(
        ["PT409", "PT400", "42501"].includes(error.code),
        `step ${step} seed ${seed}: ${error.message}`,
      );
    }
    const [check] = await f.q(
      `select
         (select count(*) from goal_vaults v where v.household_id=$1 and v.starting_cents
            + coalesce((select sum(case when direction='in' then amount_cents else -amount_cents end)
                from goal_vault_moves m where m.goal_vault_id=v.id and m.household_id=$1),0) < 0) as negative,
         (select 258495 + coalesce((select sum(amount_cents) from income_payments where household_id=$1),0)
                 - coalesce((select sum(amount_cents) from expenses where household_id=$1),0)
                 + coalesce((select sum(starting_cents) from goal_vaults where household_id=$1),0))::text as expected`,
      [f.maple],
    );
    const snap = await f.vaults(f.sam);
    assert.equal(Number(check.negative), 0, `step ${step}: negative holding`);
    const holdings = snap.vaults.reduce(
      (sum, v) => sum + BigInt(v.holdingCents),
      0n,
    );
    assert.equal(
      (BigInt(snap.accountCents) + holdings).toString(),
      check.expected,
      `step ${step} (${action})`,
    );
    assert.equal(
      snap.combinedCents,
      (BigInt(snap.accountCents) + BigInt(snap.savedCents)).toString(),
    );
    assert.equal(
      (await f.cash(f.sam, { view: "summary" })).cashCents,
      snap.accountCents,
      `step ${step}: cash snapshot`,
    );
  }
  // The sequence must exercise real writes, not just rejected ones.
  const [done] = await f.q(
    "select (select count(*) from goal_vault_moves)::int moves, (select count(*) from goal_vaults)::int vaults, (select count(*) from goal_vault_moves where version > 1)::int edited",
  );
  assert.ok(
    done.moves >= 60 && done.vaults >= 5 && done.edited >= 5,
    JSON.stringify(done),
  );
});
