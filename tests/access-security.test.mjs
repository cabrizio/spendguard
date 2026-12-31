import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import {
  actAs,
  seedSession,
  seedUser,
  stepUpKey,
  testDatabase,
} from "./database.mjs";

// 003 T045: step-up codes, leaving, ownership transfer, activity and the
// owner alerts written in the same transaction as each change.
async function setup(t) {
  const db = await testDatabase(t);
  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const sam = await seedUser(db);
  const alex = await seedUser(db);
  const maple = crypto.randomUUID();
  await q("insert into households(id,name,owner_id) values ($1,'Maple',$2)", [
    maple,
    sam,
  ]);
  await q("insert into household_members values ($1,$2)", [maple, alex]);
  async function as(user, sql, args = [], session = user) {
    await actAs(db, user, session);
    try {
      return await q(sql, args);
    } finally {
      await db.exec("reset role");
    }
  }
  // What the app does: a random code, a salt and a keyed digest.
  async function requestCode(user = sam, session = user) {
    const code = String(Math.floor(Math.random() * 1e6)).padStart(6, "0");
    const salt = randomBytes(16).toString("hex");
    const digest = createHash("sha256")
      .update(stepUpKey + salt + code)
      .digest("hex");
    const [{ r }] = await as(
      user,
      "select request_step_up($1,$2) r",
      [salt, digest],
      session,
    );
    return { code, status: r };
  }
  const verify = async (code, user = sam, session = user) =>
    (await as(user, "select verify_step_up($1) r", [code], session))[0].r;
  const remove = (member = alex, session = sam) =>
    as(sam, "select remove_member($1,$2)", [maple, member], session);
  const outbox = () =>
    q("select kind, recipient_user_id from private.mail_outbox order by id");
  const events = () =>
    q(
      "select kind from private.access_events where household_id=$1 order by id",
      [maple],
    );
  return {
    db,
    q,
    as,
    sam,
    alex,
    maple,
    requestCode,
    verify,
    remove,
    outbox,
    events,
  };
}

test("removal needs a code from this session, valid for ten minutes", async (t) => {
  const f = await setup(t);
  await assert.rejects(f.remove(), { code: "PT428" });
  const { code } = await f.requestCode();
  assert.deepEqual(await f.verify("000000" === code ? "111111" : "000000"), {
    status: "wrong",
    attemptsLeft: 4,
  });
  assert.deepEqual(await f.verify(code), { status: "verified" });
  // Another device of the same owner has no grant.
  const phone = await seedSession(f.db, f.sam);
  await assert.rejects(f.remove(f.alex, phone), { code: "PT428" });
  await f.remove();
  assert.deepEqual(await f.events(), [{ kind: "member_removed" }]);
  assert.deepEqual(await f.outbox(), [
    { kind: "member_removed", recipient_user_id: f.sam },
  ]);
  // Grants expire.
  await f.q(
    "update private.step_up_grants set expires_at = now() - interval '1 second'",
  );
  await f.q("insert into household_members values ($1,$2)", [f.maple, f.alex]);
  await assert.rejects(f.remove(), { code: "PT428" });
});

test("codes expire after five wrong entries or ten minutes, replace earlier ones and are rate limited", async (t) => {
  const f = await setup(t);
  const first = await f.requestCode();
  const second = await f.requestCode();
  assert.notEqual((await f.verify(first.code)).status, "verified");
  for (let i = 0; i < 3; i++)
    assert.equal((await f.verify("abcdef")).status, "wrong");
  assert.deepEqual(await f.verify("abcdef"), { status: "expired" });
  assert.deepEqual(await f.verify(second.code), { status: "expired" });
  const third = await f.requestCode();
  await f.q(
    "update private.step_up_challenges set expires_at = now() - interval '1 second'",
  );
  assert.deepEqual(await f.verify(third.code), { status: "expired" });
  // Two more requests reach five in the hour; the sixth is limited.
  await f.requestCode();
  await f.requestCode();
  const limited = await f.requestCode();
  assert.equal(limited.status.status, "limited");
  assert.ok(limited.status.retryAt);
  // A client cannot mint a digest without the server key.
  const salt = randomBytes(16).toString("hex");
  await f.q("delete from private.step_up_requests");
  await f.as(f.sam, "select request_step_up($1,$2)", [
    salt,
    createHash("sha256")
      .update(salt + "123456")
      .digest("hex"),
  ]);
  assert.equal((await f.verify("123456")).status, "wrong");
  // Nothing about codes is readable or written to logs.
  await actAs(f.db, f.sam);
  await assert.rejects(f.q("select * from private.step_up_challenges"), {
    code: "42501",
  });
  await f.db.exec("reset role");
});

test("members leave, owners cannot, and ownership moves only with both confirmations", async (t) => {
  const f = await setup(t);
  await assert.rejects(f.as(f.sam, "select leave_household($1)", [f.maple]), {
    message: "owner_must_transfer",
  });
  // Offer needs step-up, acceptance by the offered member swaps roles.
  await assert.rejects(
    f.as(f.sam, "select offer_ownership($1,$2)", [f.maple, f.alex]),
    { code: "PT428" },
  );
  const { code } = await f.requestCode();
  await f.verify(code);
  await f.as(f.sam, "select offer_ownership($1,$2)", [f.maple, f.alex]);
  assert.deepEqual(
    (await f.as(f.alex, "select household_id from my_ownership_offers()")).map(
      (r) => r.household_id,
    ),
    [f.maple],
  );
  await f.as(f.alex, "select accept_ownership($1)", [f.maple]);
  const [home] = await f.q("select owner_id from households where id=$1", [
    f.maple,
  ]);
  assert.equal(home.owner_id, f.alex);
  assert.deepEqual(
    (
      await f.q("select user_id from household_members where household_id=$1", [
        f.maple,
      ])
    ).map((r) => r.user_id),
    [f.sam],
  );
  assert.deepEqual(await f.outbox(), [
    { kind: "ownership_transferred", recipient_user_id: f.alex },
    { kind: "ownership_transferred", recipient_user_id: f.sam },
  ]);
  // The old owner's grant is gone and they can now leave.
  assert.equal(
    (
      await f.q(
        "select count(*)::int n from private.step_up_grants where user_id=$1",
        [f.sam],
      )
    )[0].n,
    0,
  );
  await f.as(f.sam, "select leave_household($1)", [f.maple]);
  assert.deepEqual(await f.as(f.sam, "select * from households"), []);
  assert.deepEqual(
    (await f.events()).map((e) => e.kind),
    ["ownership_offered", "ownership_transferred", "member_left"],
  );
  // Without a live offer there is nothing to accept.
  await assert.rejects(f.as(f.sam, "select accept_ownership($1)", [f.maple]), {
    code: "PT409",
  });
});

test("activity is owner-only, paged, purged after 13 months and never crosses households", async (t) => {
  const f = await setup(t);
  for (let i = 0; i < 120; i++)
    await f.q("select private.log_access($1,'invitation_sent',$2,null,$3)", [
      f.maple,
      f.sam,
      `g${i}@example.test`,
    ]);
  const page = async (before = null) =>
    (
      await f.as(f.sam, "select household_activity($1,$2) r", [f.maple, before])
    )[0].r;
  const first = await page();
  assert.equal(first.events.length, 50);
  const second = await page(first.next);
  const third = await page(second.next);
  assert.equal(third.events.length, 20);
  assert.equal(third.next, null);
  assert.equal(
    new Set(
      [...first.events, ...second.events, ...third.events].map((e) => e.id),
    ).size,
    120,
  );
  await assert.rejects(
    f.as(f.alex, "select household_activity($1)", [f.maple]),
    { code: "42501" },
  );
  // A second household owned by Sam never shows Maple's events.
  const oak = crypto.randomUUID();
  await f.q("insert into households(id,name,owner_id) values ($1,'Oak',$2)", [
    oak,
    f.sam,
  ]);
  assert.deepEqual(
    (await f.as(f.sam, "select household_activity($1) r", [oak]))[0].r.events,
    [],
  );
  await f.q(
    "update private.access_events set occurred_at = now() - interval '14 months'",
  );
  await f.q("select private.log_access($1,'member_left',$2,$2)", [
    f.maple,
    f.alex,
  ]);
  assert.equal((await page()).events.length, 1);
});

test("joining, misuse and sign-out of other devices are logged and alerted", async (t) => {
  const f = await setup(t);
  const guest = await seedUser(f.db);
  const [{ email }] = await f.q("select email from auth.users where id=$1", [
    guest,
  ]);
  const token = randomBytes(32).toString("hex");
  await f.as(f.sam, "select issue_invitation($1,$2,$3)", [
    f.maple,
    email,
    createHash("sha256").update(token).digest("hex"),
  ]);
  const prober = await seedUser(f.db);
  for (let i = 0; i < 4; i++)
    await f.as(prober, "select redeem_invitation_v2($1)", [token]);
  await f.as(guest, "select redeem_invitation_v2($1)", [token]);
  const kinds = (await f.outbox()).map((o) => o.kind);
  assert.deepEqual(kinds, ["invitation_misuse", "member_joined"]);
  assert.deepEqual(
    (await f.events()).map((e) => e.kind),
    ["invitation_sent", "invitation_accepted"],
  );
  // Sign-out of other devices logs once per household and drops grants.
  const phone = await seedSession(f.db, f.sam);
  const { code } = await f.requestCode(f.sam, phone);
  await f.verify(code, f.sam, phone);
  await f.as(f.sam, "select record_sessions_signed_out()");
  assert.equal(
    (await f.q("select count(*)::int n from private.step_up_grants"))[0].n,
    0,
  );
  assert.equal((await f.events()).at(-1).kind, "sessions_signed_out");
});
