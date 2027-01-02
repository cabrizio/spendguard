import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import { actAs, seedUser, testDatabase } from "./database.mjs";

// 003 T029: invitation limits, the failure log and the 15-minute block.
async function setup(t) {
  const db = await testDatabase(t);
  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const owner = await seedUser(db);
  const guest = await seedUser(db);
  const prober = await seedUser(db);
  const home = crypto.randomUUID();
  await q("insert into households(id,name,owner_id) values ($1,'Maple',$2)", [
    home,
    owner,
  ]);
  const [{ email }] = await q("select email from auth.users where id=$1", [
    guest,
  ]);
  async function issue(to = email) {
    const token = randomBytes(32).toString("hex");
    await actAs(db, owner);
    try {
      await q("select issue_invitation($1,$2,$3)", [
        home,
        to,
        createHash("sha256").update(token).digest("hex"),
      ]);
    } finally {
      await db.exec("reset role");
    }
    return token;
  }
  async function redeem(user, token) {
    await actAs(db, user);
    const [{ r }] = await q("select redeem_invitation_v2($1) r", [token]);
    await db.exec("reset role");
    return r;
  }
  return { db, q, owner, guest, prober, home, issue, redeem };
}

test("every failure reason is recorded and answered identically", async (t) => {
  const f = await setup(t);
  const used = await f.issue();
  assert.deepEqual(await f.redeem(f.guest, used), {
    status: "joined",
    household: f.home,
  });
  const revoked = await f.issue("someone@example.test");
  await f.q(
    "update private.invitations set revoked_at=now() where recipient='someone@example.test'",
  );
  const expired = await f.issue("later@example.test");
  await f.q(
    "update private.invitations set expires_at=now()-interval '1 second' where recipient='later@example.test'",
  );
  const wrong = await f.issue("other@example.test");
  const answers = [];
  for (const token of ["nonsense", "f".repeat(64), revoked, expired, wrong])
    answers.push(await f.redeem(f.prober, token));
  for (const a of answers) assert.deepEqual(a, { status: "failed" });
  const reasons = (
    await f.q(
      "select reason, household_id from private.invitation_failures where user_id=$1 order by id",
      [f.prober],
    )
  ).map((r) => [r.reason, r.household_id]);
  assert.deepEqual(reasons, [
    ["malformed", null],
    ["unknown", null],
    ["revoked", f.home],
    ["expired", f.home],
    ["wrong_address", f.home],
  ]);
  // A used token for the person it was meant for is also a plain failure.
  assert.deepEqual(await f.redeem(f.guest, used), { status: "failed" });
});

test("five failures in 15 minutes block every attempt, including valid ones", async (t) => {
  const f = await setup(t);
  const valid = await f.issue(
    (await f.q("select email from auth.users where id=$1", [f.prober]))[0]
      .email,
  );
  for (let i = 0; i < 5; i++) await f.redeem(f.prober, "f".repeat(64));
  const blocked = await f.redeem(f.prober, valid);
  assert.equal(blocked.status, "blocked");
  const [{ latest }] = await f.q(
    "select (max(failed_at) + interval '15 minutes')::text latest from private.invitation_failures where user_id=$1",
    [f.prober],
  );
  assert.equal(new Date(blocked.retryAt).getTime(), new Date(latest).getTime());
  // Blocked attempts are not failures, so the block does not extend itself.
  assert.equal(
    (await f.q("select count(*)::int n from private.invitation_failures"))[0].n,
    5,
  );
  // After the window the same valid token works.
  await f.q(
    "update private.invitation_failures set failed_at = failed_at - interval '16 minutes'",
  );
  assert.deepEqual(await f.redeem(f.prober, valid), {
    status: "joined",
    household: f.home,
  });
});

test("ten invitations per household per rolling day, and v1 is withdrawn", async (t) => {
  const f = await setup(t);
  for (let i = 0; i < 10; i++) await f.issue(`guest${i}@example.test`);
  await assert.rejects(f.issue("eleven@example.test"), { code: "PT429" });
  await f.q(
    "update private.invitations set created_at = created_at - interval '25 hours'",
  );
  await f.issue("eleven@example.test");
  await actAs(f.db, f.guest);
  await assert.rejects(f.q("select redeem_invitation('x')"), { code: "42501" });
  await assert.rejects(f.q("select * from private.invitation_failures"), {
    code: "42501",
  });
  await f.q("select record_invitation_failure()");
  await f.db.exec("reset role");
  assert.deepEqual(
    await f.q(
      "select reason from private.invitation_failures where user_id=$1",
      [f.guest],
    ),
    [{ reason: "malformed" }],
  );
});
