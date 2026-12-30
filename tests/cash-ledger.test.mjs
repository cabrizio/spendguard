import assert from "node:assert/strict";
import { test } from "node:test";
import { seedUser, testDatabase } from "./database.mjs";

const uuid = () => crypto.randomUUID();
const conflict = { code: "PT409" };
const april = "2024-04";

function payment(kind, cents, date = "2024-04-01") {
  return { requestId: uuid(), id: uuid(), date, kind, cents };
}

// Each function receives the household and the action-specific fields from
// contracts/account.md. The JWT supplies the actor. The route handles page
// identity and the action name.
function ledger(db, home) {
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  async function rpc(name, fields) {
    const [row] = await rows(
      `select public.${name}($1::uuid, $2::jsonb) as result`,
      [home, fields],
    );
    return row.result;
  }
  const preview = (proposal) => rpc("preview_opening", proposal);
  const confirm = (command) => rpc("set_opening", command);
  async function review(date, cents) {
    const proposal = { date, cents };
    const { version, revision, today } = await preview(proposal);
    return {
      ...proposal,
      expectedVersion: version,
      revision,
      today,
      requestId: uuid(),
    };
  }
  async function expense(date, cents) {
    const id = uuid();
    await rows("select create_expense($1,$2,$3,'Groceries','Market',$4)", [
      home,
      id,
      date,
      cents,
    ]);
    return id;
  }
  return {
    preview,
    review,
    confirm,
    expense,
    open: async (date, cents) => confirm(await review(date, cents)),
    create: (command) => rpc("create_income", command),
    update: (command) => rpc("update_income", command),
    remove: (command) => rpc("delete_income", command),
    read: (query) => rpc("cash_snapshot", query),
    snapshot: (month = april, page = 1) =>
      rpc("cash_snapshot", { view: "statement", month, page }),
    budget: async () =>
      (await rows("select * from monthly_totals($1,'2024-04-01')", [home]))[0],
    state: async () =>
      (
        await rows(
          "select last_order::text,revision::text from cash_state where household_id=$1",
          [home],
        )
      )[0],
  };
}

function totals(statement, opening, salary, extra, expenses, closing) {
  assert.equal(statement.openingCents, opening);
  assert.equal(statement.salaryCents, salary);
  assert.equal(statement.extraCents, extra);
  assert.equal(statement.incomeCents, String(BigInt(salary) + BigInt(extra)));
  assert.equal(statement.expensesCents, expenses);
  assert.equal(statement.closingCents, closing);
}

function running(statement) {
  return statement.rows.map(({ id, changeCents, runningCents }) => [
    id,
    changeCents,
    runningCents,
  ]);
}

test("household cash ledger", async (t) => {
  const db = await testDatabase(t);
  const owner = await seedUser(db);
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    owner,
  ]);

  // A separate household per scenario also detects unscoped queries.
  async function scenario(name, check) {
    await t.test(name, async () => {
      const home = uuid();
      await db.query("insert into households(id,name) values ($1,'Maple')", [
        home,
      ]);
      await db.query(
        "insert into budgets values ($1,'2024-04-01','Groceries',70000)",
        [home],
      );
      await check(ledger(db, home), home);
    });
  }

  await scenario(
    "backdated purchases change budget months without reallocating save order",
    async (account, home) => {
      const id = await account.expense("2024-05-01", 1000);
      await account.expense("2024-04-30", 2505);
      assert.equal((await account.budget()).spent_cents, "2505");
      const edit = () =>
        db.query(
          "select * from update_expense($1,$2,1,'2024-04-30','Groceries','Market',1000)",
          [home, id],
        );
      const [moved] = (await edit()).rows;
      assert.equal(Number(moved.save_order), 1);
      assert.equal(moved.version, 2);
      await assert.rejects(edit(), conflict);
      assert.equal((await account.budget()).remaining_cents, "66495");
      assert.deepEqual(await account.state(), {
        last_order: "2",
        revision: "3",
      });
    },
  );

  await scenario(
    "conditional snapshots bind local date, revision and complete view scope",
    async (account, home) => {
      const query = { view: "statement", month: april, page: 1 };
      const first = await account.read(query);
      assert.equal(first.household, home);
      assert.equal(first.revision, "0");
      const known = {
        pageUserId: owner,
        household: home,
        ...query,
        revision: first.revision,
        today: first.today,
      };
      assert.deepEqual(await account.read({ ...query, known }), {
        unchanged: true,
      });
      for (const change of [
        { pageUserId: uuid() },
        { household: uuid() },
        { month: "2024-03" },
        { page: 2 },
        { today: "2020-01-01" },
        { revision: "1" },
      ]) {
        assert.deepEqual(
          await account.read({ ...query, known: { ...known, ...change } }),
          first,
        );
      }
      const summary = await account.read({ view: "summary", known });
      assert.equal(summary.cashCents, "0");
      assert.equal(summary.statement, undefined);
      const previous = {
        pageUserId: owner,
        household: home,
        view: "summary",
        revision: summary.revision,
        today: summary.today,
      };
      assert.deepEqual(
        await account.read({ view: "summary", known: previous }),
        { unchanged: true },
      );
      await account.expense("2024-04-04", 5);
      const updated = await account.read({ ...query, known });
      assert.equal(updated.cashCents, "-5");
      assert.equal(updated.revision, "1");
      assert.equal(updated.statement.start, "2024-04-04");
      assert.equal(updated.statement.end, "2024-04-30");

      // Pick a zone whose calendar date differs from UTC at test time.
      const [{ zone }] = (
        await db.query(
          `select case when extract(hour from statement_timestamp() at time zone 'UTC') < 12
           then 'Etc/GMT+12' else 'Pacific/Kiritimati' end as zone`,
        )
      ).rows;
      const other = uuid();
      const [{ today }] = (
        await db.query(
          "insert into households(id,name,time_zone) values ($1,'Island',$2) returning (statement_timestamp() at time zone time_zone)::date::text as today",
          [other, zone],
        )
      ).rows;
      const local = await ledger(db, other).read({ view: "statement" });
      assert.equal(local.today, today);
      assert.equal(local.statement.end, today);
      assert.equal(local.statement.month, today.slice(0, 7));
      assert.equal(local.statement.page, 1);
      assert.equal(local.cashCents, "0");
    },
  );

  await scenario(
    "months before the opening have no cash balance and invalid queries fail",
    async (account, home) => {
      await account.expense("2024-02-29", 100);
      await account.open("2024-03-01", "5");
      const past = await account.snapshot("2024-02");
      assert.equal(past.cashCents, "5");
      assert.equal(past.statement.beforeOpening, true);
      assert.equal(past.statement.start, null);
      assert.equal(past.statement.end, "2024-02-29");
      assert.equal(past.statement.openingCents, null);
      assert.equal(past.statement.closingCents, null);
      assert.deepEqual(past.statement.rows, []);
      const query = { view: "statement", month: april, page: 1 };
      const known = {
        ...query,
        household: home,
        pageUserId: owner,
        today: past.today,
        revision: past.revision,
      };
      for (const fields of [
        { view: "unknown" },
        { view: "summary" },
        { view: null },
        { month: "2024-13" },
        { month: "2024-2" },
        { month: "0000-01" },
        { month: "9999-12" },
        { page: 0 },
        { page: 1.5 },
        { page: "1" },
        { page: true },
        { page: null },
        { page: 100000000 },
        { extra: 1 },
        { known: [] },
        { known: { ...known, today: "2024-02-30" } },
        { known: { ...known, revision: 1 } },
        { known: { ...known, other: 0 } },
      ]) {
        await assert.rejects(account.read({ ...query, ...fields }), {
          code: "PT400",
        });
      }
    },
  );

  await scenario(
    "assumed zero starts at the first receipt and differs from explicit zero",
    async (account) => {
      const empty = await account.snapshot();
      assert.equal(empty.cashCents, "0");
      assert.equal(empty.opening.assumed, true);
      assert.equal(empty.opening.date, null);
      assert.deepEqual(empty.statement.rows, []);

      const salary = payment("salary", "200000", "2024-04-05");
      await account.create(salary);
      const first = await account.snapshot();
      assert.equal(first.cashCents, "200000");
      assert.equal(first.opening.assumed, true);
      assert.equal(first.opening.date, salary.date);
      assert.equal(first.opening.cents, "0");
      totals(first.statement, "0", "200000", "0", "0", "200000");

      await account.open("2024-04-01", "0");
      const explicit = await account.snapshot();
      assert.equal(explicit.opening.assumed, false);
      assert.equal(explicit.opening.date, "2024-04-01");
      assert.equal(explicit.opening.cents, "0");
      assert.equal(explicit.cashCents, first.cashCents);
    },
  );

  await scenario(
    "negative mid-month start excludes earlier activity only from cash",
    async (account, home) => {
      const early = await account.expense("2024-04-14", 500);
      await account.create(payment("salary", "200000", "2024-04-14"));
      const debit = await account.expense("2024-04-15", 250);
      await account.open("2024-04-15", "-1000");
      const partial = await account.snapshot();
      assert.equal(partial.statement.start, "2024-04-15");
      assert.equal(partial.cashCents, "-1250");
      totals(partial.statement, "-1000", "0", "0", "250", "-1250");
      assert.deepEqual(running(partial.statement), [[debit, "-250", "-1250"]]);
      assert.equal((await account.budget()).spent_cents, "750");

      // Moving an earlier purchase onto the opening date retains original save order.
      await db.query(
        "select update_expense($1,$2,1,'2024-04-15','Groceries','Market',500)",
        [home, early],
      );
      const moved = await account.snapshot();
      assert.equal(moved.cashCents, "-1750");
      assert.deepEqual(running(moved.statement), [
        [early, "-500", "-1500"],
        [debit, "-250", "-1750"],
      ]);
      assert.equal((await account.budget()).spent_cents, "750");
    },
  );

  await scenario(
    "same-day credits and debits retain save order through corrections",
    async (account) => {
      await account.expense("2024-03-31", 1000);
      await account.open("2024-04-01", "50000");
      const market = await account.expense("2024-04-01", 2505);
      assert.equal((await account.snapshot()).cashCents, "47495");
      const salary = payment("salary", "200000");
      await account.create(salary);
      assert.equal((await account.snapshot()).cashCents, "247495");
      const extra = payment("extra", "15000");
      await account.create(extra);
      assert.equal((await account.snapshot()).cashCents, "262495");
      const bus = await account.expense("2024-04-01", 4000);
      const saved = await account.snapshot();
      assert.equal(saved.cashCents, "258495");
      totals(saved.statement, "50000", "200000", "15000", "6505", "258495");
      assert.deepEqual(running(saved.statement), [
        [market, "-2505", "47495"],
        [salary.id, "200000", "247495"],
        [extra.id, "15000", "262495"],
        [bus, "-4000", "258495"],
      ]);
      const budget = await account.budget();
      assert.equal(budget.remaining_cents, "63495");

      await account.update({
        ...extra,
        requestId: uuid(),
        expectedVersion: 1,
        cents: "10000",
      });
      const corrected = await account.snapshot();
      assert.equal(corrected.cashCents, "253495");
      assert.deepEqual(running(corrected.statement).slice(2), [
        [extra.id, "10000", "257495"],
        [bus, "-4000", "253495"],
      ]);
      await account.remove({
        id: extra.id,
        expectedVersion: 2,
        requestId: uuid(),
      });
      const deleted = await account.snapshot();
      assert.equal(deleted.cashCents, "243495");
      totals(deleted.statement, "50000", "200000", "0", "6505", "243495");
      assert.equal(deleted.statement.rows.length, 3);
      assert.deepEqual(await account.budget(), budget);
    },
  );

  await scenario(
    "backdating updates a closed month, an empty month and later running cash",
    async (account) => {
      await account.open("2024-04-01", "50000");
      await account.expense("2024-04-01", 2505);
      await account.create(payment("salary", "200000", "2024-04-05"));
      await account.create(payment("extra", "15000", "2024-04-08"));
      await account.expense("2024-04-10", 4000);
      const may = await account.snapshot("2024-05");
      totals(may.statement, "258495", "0", "0", "0", "258495");
      assert.deepEqual(may.statement.rows, []);
      assert.equal(may.statement.hasMore, false);

      const june = await account.expense("2024-06-01", 500);
      const late = await account.expense("2024-04-30", 1000);
      const past = await account.snapshot();
      assert.equal(past.statement.closingCents, "257495");
      assert.equal(past.cashCents, "256995");
      assert.deepEqual(running(past.statement).at(-1), [
        late,
        "-1000",
        "257495",
      ]);
      totals(
        (await account.snapshot("2024-05")).statement,
        "257495",
        "0",
        "0",
        "0",
        "257495",
      );
      const later = await account.snapshot("2024-06");
      assert.equal(later.statement.openingCents, "257495");
      assert.deepEqual(running(later.statement), [[june, "-500", "256995"]]);
    },
  );

  await scenario(
    "opening preview is read-only and confirmation checks revision and version",
    async (account) => {
      await account.expense("2024-04-01", 2505);
      const before = await account.state();
      const preview = await account.preview({
        date: "2024-04-01",
        cents: "50000",
      });
      assert.equal(preview.currentCents, "-2505");
      assert.equal(preview.proposedCents, "47495");
      assert.equal(preview.version, 0);
      assert.equal(preview.revision, before.revision);
      assert.deepEqual(await account.state(), before);
      const stale = await account.review("2024-04-01", "50000");
      await account.expense("2024-04-02", 1);
      await assert.rejects(account.confirm(stale), conflict);
      const fresh = await account.review("2024-04-01", "50000");
      const receipt = await account.confirm(fresh);
      assert.equal(receipt.version, 1);
      const saved = await account.state();
      assert.deepEqual(await account.confirm(fresh), receipt);
      const correction = await account.review("2024-04-01", "-100");
      assert.equal(correction.expectedVersion, 1);
      await assert.rejects(
        account.confirm({ ...correction, expectedVersion: 0 }),
        conflict,
      );
      assert.deepEqual(await account.state(), saved);
      assert.equal((await account.confirm(correction)).version, 2);
    },
  );

  await scenario(
    "opening previews compare both start dates including same-day activity and wide sums",
    async (account, home) => {
      await account.expense("2024-04-01", 100);
      await account.create(payment("salary", "999999999", "2024-04-02"));
      await account.create(payment("extra", "999999999", "2024-04-02"));
      await account.expense("2024-04-02", 1);
      const review = await account.review("2024-04-02", "999999999");
      assert.deepEqual(await account.confirm(review), {
        requestId: review.requestId,
        key: home,
        version: 1,
      });
      const before = await account.state();
      for (const [date, total] of [
        ["2024-04-01", "1999999892"],
        ["2024-04-02", "1999999992"],
        ["2024-04-03", "-5"],
      ]) {
        const preview = await account.preview({ date, cents: "-5" });
        assert.equal(preview.currentCents, "2999999996");
        assert.equal(preview.proposedCents, total);
      }
      await assert.rejects(
        account.confirm({ ...review, cents: "0" }),
        conflict,
      );
      assert.deepEqual(await account.state(), before);
    },
  );

  await scenario(
    "invalid commands leave balances, order and request IDs available for a corrected retry",
    async (account) => {
      const invalid = { code: "PT400" };
      const opening = await account.review("2024-04-01", "-100");
      await account.confirm(opening);
      const before = await account.state();
      const income = payment("salary", "100");
      const proposal = { date: income.date, cents: "0" };
      for (const fields of [
        { date: "2023-02-29" },
        { date: "9999-12-31" },
        { date: "today" },
        { cents: 100 },
        { cents: null },
        { cents: "1.5" },
        { cents: "1000000000" },
        { cents: "01" },
        { cents: "-0" },
        { created_by: uuid() },
        { role: "owner" },
      ]) {
        await assert.rejects(
          account.preview({ ...proposal, ...fields }),
          invalid,
        );
        await assert.rejects(account.create({ ...income, ...fields }), invalid);
      }
      for (const fields of [
        { id: "invalid" },
        { requestId: null },
        { kind: "gift" },
        { cents: "-1" },
        { cents: "0" },
        { description: 5 },
        { description: "x".repeat(81) },
        { version: 1 },
        { save_order: 2 },
      ])
        await assert.rejects(account.create({ ...income, ...fields }), invalid);
      const correction = await account.review(income.date, "0");
      for (const fields of [
        { revision: 1 },
        { revision: "01" },
        { revision: "9223372036854775808" },
        { today: "infinity" },
        { expectedVersion: "1" },
        { expectedVersion: -1 },
      ])
        await assert.rejects(
          account.confirm({ ...correction, ...fields }),
          invalid,
        );
      assert.deepEqual(await account.state(), before);
      assert.equal((await account.preview(proposal)).currentCents, "-100");
      const created = await account.create({
        ...income,
        description: "  Pay  ",
      });
      assert.deepEqual(created, {
        requestId: income.requestId,
        key: income.id,
        version: 1,
      });
      assert.deepEqual(
        await account.create({ ...income, description: "Pay" }),
        created,
      );
      const saved = await account.state();
      const edit = { ...income, requestId: uuid(), expectedVersion: 1 };
      for (const expectedVersion of [null, 0, 1.5, 2147483648, "1"]) {
        await assert.rejects(
          account.update({ ...edit, expectedVersion }),
          invalid,
        );
        await assert.rejects(
          account.remove({
            id: edit.id,
            requestId: edit.requestId,
            expectedVersion,
          }),
          invalid,
        );
      }
      await assert.rejects(
        account.create({ ...income, requestId: uuid() }),
        conflict,
      );
      assert.deepEqual(await account.state(), saved);
      assert.equal((await account.preview(proposal)).currentCents, "0");
    },
  );

  await scenario(
    "loss of email verification denies opening previews and saved receipts",
    async (account) => {
      const income = payment("extra", "100");
      const created = await account.create(income);
      const review = await account.review(income.date, "0");
      await account.confirm(review);
      const saved = await account.state();
      const setVerified = async (verified) => {
        await db.exec("reset role");
        await db.query(
          "update auth.users set email_confirmed_at = case when $2 then now() end where id = $1",
          [owner, verified],
        );
        await db.exec("set role authenticated");
      };
      await setVerified(false);
      try {
        const denied = { code: "42501" };
        await assert.rejects(
          account.preview({ date: income.date, cents: "0" }),
          denied,
        );
        await assert.rejects(account.confirm(review), denied);
        await assert.rejects(account.create(income), denied);
      } finally {
        await setVerified(true);
      }
      assert.deepEqual(await account.create(income), created);
      assert.deepEqual(await account.state(), saved);
    },
  );

  await scenario(
    "income retries are idempotent and stale versions cannot replace a payment",
    async (account, home) => {
      const income = payment("extra", "15000");
      const created = await account.create(income);
      assert.equal(created.version, 1);
      const saved = await account.state();
      assert.deepEqual(saved, { last_order: "1", revision: "1" });
      assert.deepEqual(await account.create(income), created);
      await assert.rejects(
        account.create({ ...income, cents: "10000" }),
        conflict,
      );
      assert.deepEqual(await account.state(), saved);
      await account.create(payment("extra", "15000"));
      const edit = {
        ...income,
        requestId: uuid(),
        expectedVersion: 1,
        cents: "10000",
      };
      const edited = await account.update(edit);
      assert.equal(edited.version, 2);
      const afterEdit = await account.state();
      assert.deepEqual(afterEdit, { last_order: "2", revision: "3" });
      assert.deepEqual(await account.update(edit), edited);
      await assert.rejects(
        account.update({ ...edit, requestId: uuid(), cents: "1" }),
        conflict,
      );
      const deletion = { id: income.id, expectedVersion: 1, requestId: uuid() };
      await assert.rejects(account.remove(deletion), conflict);
      assert.deepEqual(await account.state(), afterEdit);
      const payments = async () =>
        (
          await db.query(
            "select amount_cents,version from income_payments where household_id=$1 order by save_order",
            [home],
          )
        ).rows;
      assert.deepEqual(await payments(), [
        { amount_cents: 10000, version: 2 },
        { amount_cents: 15000, version: 1 },
      ]);
      const remove = { ...deletion, expectedVersion: 2, requestId: uuid() };
      const removed = await account.remove(remove);
      assert.equal(removed.version, null);
      const afterDelete = await account.state();
      assert.deepEqual(afterDelete, { last_order: "2", revision: "4" });
      assert.deepEqual(await account.remove(remove), removed);
      assert.deepEqual(await account.create(income), created);
      assert.deepEqual(await account.state(), afterDelete);
      assert.deepEqual(await payments(), [{ amount_cents: 15000, version: 1 }]);
    },
  );

  await scenario(
    "full totals and running balances precede 25-row pagination beyond 1,000 entries",
    async (account, home) => {
      await account.expense("2024-03-31", 1);
      await db.query(
        `insert into expenses(household_id,spent_on,payee,category,amount_cents)
       select $1,'2024-04-01','Shop','Groceries',999999999 from generate_series(1,1001)`,
        [home],
      );
      assert.equal((await account.budget()).spent_cents, "1000999998999");
      const ordered = (
        await db.query(
          "select id from expenses where household_id=$1 and spent_on='2024-04-01' order by save_order",
          [home],
        )
      ).rows;
      assert.equal(ordered.length, 1001);
      for (let page = 1; page <= 41; page++) {
        const { cashCents, statement } = await account.snapshot(april, page);
        assert.equal(cashCents, "-1000999999000");
        totals(statement, "-1", "0", "0", "1000999998999", "-1000999999000");
        assert.equal(statement.page, page);
        assert.equal(statement.hasMore, page < 41);
        assert.equal(statement.rows.length, page === 41 ? 1 : 25);
        for (const [i, row] of statement.rows.entries()) {
          const position = (page - 1) * 25 + i + 1;
          assert.equal(row.id, ordered[position - 1].id);
          assert.equal(
            row.runningCents,
            String(-1n - BigInt(position) * 999999999n),
          );
        }
      }
    },
  );
});
