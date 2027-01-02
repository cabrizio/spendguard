import { actAs, seedUser, testDatabase } from "./database.mjs";

// Shared PGlite fixture for 003 vault tests. Maple's account total is
// $2,584.95 today through an explicit opening dated today.
export const uuid = () => crypto.randomUUID();

export async function vaultFixture(t) {
  const db = await testDatabase(t);
  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const sam = await seedUser(db);
  const alex = await seedUser(db);
  const riley = await seedUser(db);
  const stranger = await seedUser(db);
  const maple = uuid();
  const birch = uuid();
  await q(
    "insert into households(id,name,owner_id) values ($1,'Maple',$2),($3,'Birch',$4)",
    [maple, sam, birch, riley],
  );
  await q("insert into household_members values ($1,$2),($3,$2)", [
    maple,
    alex,
    birch,
  ]);

  async function as(user, sql, args = []) {
    await actAs(db, user);
    try {
      return await q(sql, args);
    } finally {
      await db.exec("reset role");
    }
  }
  async function rpc(user, fn, target, command) {
    const [row] = await as(user, `select ${fn}($1,$2) as r`, [target, command]);
    return row.r;
  }
  const [{ today }] = await q(
    "select (now() at time zone 'UTC')::date::text as today",
  );
  const preview = await rpc(sam, "preview_opening", maple, {
    date: today,
    cents: "258495",
  });
  await rpc(sam, "set_opening", maple, {
    requestId: uuid(),
    date: today,
    cents: "258495",
    expectedVersion: preview.version,
    revision: preview.revision,
    today: preview.today,
  });

  const create = (user, fields, target = maple) =>
    rpc(user, "create_goal_vault", target, {
      requestId: uuid(),
      id: uuid(),
      category: "holiday",
      ...fields,
    });
  const move = (user, vault, direction, amountCents, extra = {}) =>
    rpc(user, "move_goal_vault", extra.target ?? maple, {
      requestId: uuid(),
      id: uuid(),
      vault,
      direction,
      date: today,
      amountCents,
      ...Object.fromEntries(
        Object.entries(extra).filter(([k]) => k !== "target"),
      ),
    });
  const vaults = (user, query = {}, target = maple) =>
    rpc(user, "vault_snapshot", target, query);
  // The 003 app opts in to vault totals; see "households without vaults".
  const cash = (
    user,
    query = { view: "statement", vaults: true },
    target = maple,
  ) => rpc(user, "cash_snapshot", target, query);

  return {
    db,
    q,
    as,
    rpc,
    today,
    sam,
    alex,
    riley,
    stranger,
    maple,
    birch,
    create,
    move,
    vaults,
    cash,
  };
}
