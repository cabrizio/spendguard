import assert from "node:assert/strict";
import { test } from "node:test";
import { actAs, seedUser, testDatabase } from "./database.mjs";

// 003 T030: operator alerts, outbox atomicity, claiming and templates.
// pg_net and pg_cron are absent in PGlite, so delivery itself is covered
// live; claiming, rendering and the safety checks are covered here.
async function setup(t) {
  const db = await testDatabase(t);
  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const prober = await seedUser(db);
  const deny = async (n, kind = "account.snapshot") => {
    await actAs(db, prober);
    for (let i = 0; i < n; i++) await q("select record_denial($1)", [kind]);
    await db.exec("reset role");
  };
  const operatorRows = () =>
    q("select params from private.mail_outbox where kind='operator_denials'");
  return { db, q, prober, deny, operatorRows };
}

test("20 denials in 10 minutes enqueue one operator alert per hour", async (t) => {
  const f = await setup(t);
  await f.deny(19);
  assert.equal((await f.operatorRows()).length, 0);
  await f.deny(1, "vaults.write");
  const [row] = await f.operatorRows();
  assert.equal(row.params.userId, f.prober);
  assert.equal(row.params.count, 20);
  assert.deepEqual(row.params.kinds, {
    "account.snapshot": 19,
    "vaults.write": 1,
  });
  await f.deny(30);
  assert.equal((await f.operatorRows()).length, 1);
  // An hour later a new burst alerts again.
  await f.q(
    "update private.mail_outbox set created_at = created_at - interval '61 minutes'",
  );
  await f.q(
    "update private.security_denials set occurred_at = occurred_at - interval '11 minutes'",
  );
  await f.deny(20);
  assert.equal((await f.operatorRows()).length, 2);
});

test("outbox rows commit and roll back with their transaction", async (t) => {
  const f = await setup(t);
  await f.db.exec("begin");
  await f.q(
    'select private.enqueue_mail(\'operator_denials\', null, null, \'{"userId":"x","count":1}\')',
  );
  await f.db.exec("rollback");
  assert.equal(
    (await f.q("select count(*)::int n from private.mail_outbox"))[0].n,
    0,
  );
  await assert.rejects(
    f.q(
      "select private.enqueue_mail('operator_denials', null, null, '{\"amountCents\":\"100\"}')",
    ),
    { code: "22023" },
  );
  await assert.rejects(
    f.q(
      "insert into private.mail_outbox(kind, recipient_user_id, operator) values ('member_left', null, true)",
    ),
    { code: "23514" },
  );
  await actAs(f.db, f.prober);
  await assert.rejects(f.q("select * from private.mail_outbox"), {
    code: "42501",
  });
  await assert.rejects(f.q("select private.deliver_mail()"), { code: "42501" });
});

test("claims lease rows once, back off retries and give up after a day", async (t) => {
  const f = await setup(t);
  for (let i = 0; i < 3; i++)
    await f.q(
      "select private.enqueue_mail('operator_denials', null, null, $1)",
      [{ userId: String(i), count: 20 }],
    );
  assert.equal((await f.q("select * from private.claim_mail(2)")).length, 2);
  assert.equal((await f.q("select * from private.claim_mail(10)")).length, 1);
  assert.equal((await f.q("select * from private.claim_mail(10)")).length, 0);
  // Lease expired but backoff (attempts² × 30 s) not yet elapsed.
  await f.q(
    "update private.mail_outbox set claimed_until = now() - interval '1 second'",
  );
  assert.equal((await f.q("select * from private.claim_mail(10)")).length, 0);
  await f.q(
    "update private.mail_outbox set created_at = created_at - interval '31 seconds', claimed_until = null",
  );
  assert.equal((await f.q("select * from private.claim_mail(10)")).length, 3);
  await f.q(
    "update private.mail_outbox set created_at = now() - interval '25 hours', claimed_until = null",
  );
  assert.equal((await f.q("select * from private.claim_mail(10)")).length, 0);
});

test("templates name who, what and when but never amounts or links", async (t) => {
  const f = await setup(t);
  const owner = await seedUser(f.db);
  const home = crypto.randomUUID();
  await f.q(
    "insert into households(id,name,owner_id,time_zone) values ($1,'Maple',$2,'Europe/Rome')",
    [home, owner],
  );
  for (const kind of [
    "member_joined",
    "member_left",
    "member_removed",
    "ownership_transferred",
    "invitation_misuse",
  ])
    await f.q("select private.enqueue_mail($1, $2, $3, $4)", [
      kind,
      owner,
      home,
      {
        householdName: "Maple",
        actorId: owner,
        subjectId: f.prober,
        at: "2026-12-31T10:00:00Z",
        timeZone: "Europe/Rome",
      },
    ]);
  await f.deny(20);
  const mails = await f.q(
    "select m.kind, r.* from private.mail_outbox m, private.render_mail(m.id) r order by m.id",
  );
  assert.equal(mails.length, 6);
  for (const mail of mails) {
    assert.doesNotMatch(
      mail.body + mail.subject,
      /\$|https?:|token|cents|#[0-9a-f]{16}/i,
      mail.kind,
    );
    if (mail.kind === "operator_denials") assert.equal(mail.recipient, null);
    else {
      assert.match(mail.recipient, /@example\.test$/);
      assert.match(mail.body, /Maple/);
      assert.match(mail.body, /2026-12-31 11:00 \(Europe\/Rome\)/);
    }
  }
});
