import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { grantStepUp, testDatabase } from "./database.mjs";

test("household invitations", async (t) => {
  const db = await testDatabase(t);
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  const [owner, guest, other, home] = Array.from({ length: 4 }, () =>
    crypto.randomUUID(),
  );
  const email = "guest@example.test";
  await rows(
    `insert into auth.users values ($1,'owner@example.test',now()),($2,$4,null),($3,'other@example.test',now())`,
    [owner, guest, other, email],
  );
  await rows(
    "insert into households(id,name,owner_id) values ($1,'Maple',$2)",
    [home, owner],
  );
  // 003: removing members and revoking invitations need a step-up grant.
  await grantStepUp(db, owner);
  async function login(id) {
    await db.exec("set role authenticated");
    await rows("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  }
  async function issue() {
    const token = randomBytes(32).toString("hex");
    const digest = createHash("sha256").update(token).digest("hex");
    const [{ id }] = await rows("select issue_invitation($1,$2,$3) id", [
      home,
      email.toUpperCase(),
      digest,
    ]);
    return { token, id };
  }
  // 003: redemption returns a status so failures persist for throttling.
  // Map it back to the original contract these checks were written for.
  const redeem = async (token) => {
    const [{ r }] = await rows("select redeem_invitation_v2($1) r", [token]);
    if (r.status !== "joined")
      throw Object.assign(new Error("Invitation unavailable"), {
        code: "PT409",
      });
    return [{ home: r.household }];
  };
  const revoke = (id) => rows("select revoke_invitation($1,$2)", [home, id]);
  const remove = () => rows("select remove_member($1,$2)", [home, guest]);
  const access = () => rows("select * from household_access($1)", [home]);
  const denied = { code: "42501" };
  const unavailable = { code: "PT409" };

  await login(owner);
  const first = await issue();
  assert.equal((await access()).length, 1);
  await assert.rejects(rows("select * from private.invitations"), denied);
  await login(other);
  await assert.rejects(redeem(first.token), unavailable);
  await assert.rejects(redeem("0".repeat(64)), unavailable);
  await assert.rejects(access(), denied);
  await assert.rejects(revoke(first.id), denied);
  await login(guest);
  await assert.rejects(redeem(first.token), unavailable);
  await db.exec("reset role; update auth.users set email_confirmed_at=now()");
  await login(owner);
  await revoke(first.id);
  const expired = await issue();
  await db.exec("reset role");
  const [{ lifetime }] = await rows(
    "select extract(epoch from (expires_at-created_at))::int lifetime from private.invitations where id=$1",
    [expired.id],
  );
  assert.equal(lifetime, 48 * 3600);
  await rows(
    "update private.invitations set created_at=now()-interval '48 hours',expires_at=now() where id=$1",
    [expired.id],
  );
  await login(guest);
  await assert.rejects(redeem(first.token), unavailable);
  await assert.rejects(redeem(expired.token), unavailable);
  assert.deepEqual(await rows("select * from households"), []);
  await login(owner);
  const replaced = await issue();
  const valid = await issue();
  await login(guest);
  await assert.rejects(redeem(replaced.token), unavailable);
  assert.deepEqual(await redeem(valid.token), [{ home }]);
  await assert.rejects(redeem(valid.token), unavailable);
  await assert.rejects(issue(), denied);
  await assert.rejects(remove(), denied);
  await assert.rejects(access(), denied);
  await rows("select create_expense($1,$2,'2024-01-01','Other','Store',123)", [
    home,
    crypto.randomUUID(),
  ]);
  await login(owner);
  assert.equal((await access())[0].kind, "member");
  await remove();
  assert.deepEqual(await access(), []);
  assert.equal(
    (await rows("select created_by from expenses"))[0].created_by,
    guest,
  );
  await login(guest);
  assert.deepEqual(await rows("select * from expenses"), []);
  await assert.rejects(redeem(valid.token), unavailable);
  await db.exec("set role anon");
  await assert.rejects(redeem(valid.token), denied);
});
