import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { seedUser, testDatabase } from "./database.mjs";
import { candidate, confirmation, selection } from "./import-fixtures.mjs";

const writing = "20261229000700_confirm_import.sql";
const denied = { code: "42501" };
const conflict = { code: "PT409" };
const invalid = { code: "PT400" };

test("household import claims and atomic confirmation", async (t) => {
  const db = await testDatabase(t);
  const owner = await seedUser(db),
    member = await seedUser(db),
    outsider = await seedUser(db);
  async function sql(query, params = []) {
    try {
      return (await db.query(query, params)).rows;
    } catch (error) {
      // PGlite errors include request parameters. Only report the SQL state.
      const failure = new Error(
        "Database operation failed (" + error.code + ")",
      );
      failure.code = error.code;
      throw failure;
    }
  }
  async function login(actor) {
    await db.exec("set role authenticated");
    await sql("select set_config('request.jwt.claim.sub',$1,false)", [actor]);
  }
  async function household({ shared = true } = {}) {
    await db.exec("reset role");
    const id = uuid();
    await sql(
      "insert into households(id,name,owner_id,time_zone) values ($1,'Maple',$2,'UTC')",
      [id, owner],
    );
    if (shared) {
      await sql(
        "insert into household_members(household_id,user_id) values ($1,$2)",
        [id, member],
      );
    }
    await login(owner);
    return id;
  }
  const cedar = await household({ shared: false });
  async function scenario(name, migration, run) {
    await t.test(name, async (sub) => {
      const home = await household();
      async function rpc(name, data, target = home) {
        const [row] = await sql(
          `select public.${name}($1::uuid,$2::jsonb) as result`,
          [target, data],
        );
        return row.result;
      }
      const snapshot = () =>
        rpc("cash_snapshot", { view: "statement", month: "2024-04" });
      const matches = (candidates, target) =>
        rpc("import_matches", { candidates }, target);
      const confirm = (command, target) =>
        rpc("confirm_import", command, target);
      const purchase = () =>
        sql(
          "select create_expense($1,$2,'2024-04-01','Groceries','Market',2505)",
          [home, uuid()],
        );
      const state = async () => {
        const [counters] = await sql(
          "select revision,last_order from cash_state where household_id=$1",
          [home],
        );
        return { snapshot: await snapshot(), counters };
      };
      // Only the fixture owner of the database can inspect private persistence.
      async function stored() {
        await db.exec("reset role");
        try {
          const claims = await sql(
            "select entry_id,entry_kind from private.import_sources where household_id=$1 order by entry_id",
            [home],
          );
          const receipts = await sql(
            "select actor_id,result from private.cash_requests where household_id=$1 and operation='confirmImport'",
            [home],
          );
          return { claims, receipts };
        } finally {
          await login(owner);
        }
      }
      if (
        migration &&
        process.env.CASH_IMPORT_STRICT !== "1" &&
        !existsSync(
          new URL("../supabase/migrations/" + migration, import.meta.url),
        )
      ) {
        sub.todo("Awaiting " + migration);
        return;
      }
      await run({ home, matches, confirm, snapshot, purchase, state, stored });
    });
  }

  await scenario(
    "baseline purchases are visible to members and isolated across households",
    null,
    async ({ purchase, snapshot }) => {
      await purchase();
      await login(member);
      assert.equal((await snapshot()).cashCents, "-2505");
      assert.equal(
        (
          await sql(
            "select count(*)::int as n from expenses where household_id=$1",
            [cedar],
          )
        )[0].n,
        0,
      );
      await login(outsider);
      assert.equal(await snapshot(), null);
    },
  );

  await scenario(
    "claims have RLS, minimal columns and no direct app grants",
    null,
    async () => {
      await db.exec("reset role");
      const [table] = await sql(
        "select relrowsecurity from pg_class where oid='private.import_sources'::regclass",
      );
      assert.ok(table.relrowsecurity);
      const columns = await sql(
        "select attname from pg_attribute where attrelid='private.import_sources'::regclass and attnum>0 and not attisdropped order by attname",
      );
      assert.deepEqual(
        columns.map((c) => c.attname),
        ["entry_id", "entry_kind", "household_id", "source_token"],
      );
      for (const role of ["anon", "authenticated"]) {
        const [grants] = await sql(
          "select has_table_privilege($1,'private.import_sources','select,insert,update,delete') as allowed",
          [role],
        );
        assert.equal(grants.allowed, false);
      }
      await login(owner);
      await assert.rejects(sql("select * from private.import_sources"), denied);
    },
  );

  await scenario(
    "only the same household, day, direction and absolute amount can match",
    null,
    async ({ matches, purchase, state }) => {
      await purchase();
      const before = await state();
      const keys = [
        candidate(selection()),
        { ...candidate(selection()), date: "2024-04-02" },
        candidate(selection("salary")),
        candidate(selection("expense", "2506")),
      ];
      const review = await matches(keys);
      assert.deepEqual(
        review.results,
        keys.map(({ rowId }, i) => ({
          rowId,
          status: i === 0 ? "possible" : "clear",
        })),
      );
      assert.equal(review.revision, before.snapshot.revision);
      assert.equal(review.today, before.snapshot.today);
      assert.equal(
        (await matches([keys[0]], cedar)).results[0].status,
        "clear",
      );
      const both = await matches([
        keys[1],
        { ...keys[1], rowId: uuid(), sourceToken: selection().sourceToken },
      ]);
      assert.deepEqual(
        both.results.map((r) => r.status),
        ["possible", "possible"],
      );
      await assert.rejects(
        matches([{ ...keys[0], payee: "Private" }]),
        invalid,
      );
      assert.deepEqual(await state(), before);
      await login(outsider);
      await assert.rejects(matches(keys), denied);
    },
  );

  await scenario(
    "exact claims stay private and take precedence over edited and duplicate keys",
    null,
    async ({ home, matches, state }) => {
      const row = selection();
      const key = candidate(row);
      const before = await state();
      await db.exec("set role spendguard_cash_writer");
      const claim = (target) =>
        sql(
          "insert into private.import_sources(household_id,source_token,entry_kind,entry_id) values ($1,$2,'expense',$3)",
          [target, row.sourceToken, row.id],
        );
      await claim(home);
      await assert.rejects(claim(home), { code: "23505" });
      await login(member);
      await assert.rejects(matches([key], cedar), denied);
      const other = candidate(selection());
      const result = await matches([key, other]);
      assert.deepEqual(result, {
        revision: before.snapshot.revision,
        today: before.snapshot.today,
        openingDate: null,
        results: [
          { rowId: key.rowId, status: "imported" },
          { rowId: other.rowId, status: "possible" },
        ],
      });
      assert.equal(
        (await matches([{ ...key, cents: "11" }])).results[0].status,
        "imported",
      );
      await login(owner);
      assert.equal((await matches([key], cedar)).results[0].status, "clear");
      assert.deepEqual(await state(), before);
      await sql("select remove_member($1,$2)", [home, member]);
      await login(member);
      await assert.rejects(matches([key]), denied);
      await db.exec("set role spendguard_cash_writer");
      assert.deepEqual(await sql("select 1 from private.import_sources"), []);
      await assert.rejects(claim(cedar), denied);
      await db.exec("reset role");
      const unverified = await seedUser(db, { verified: false });
      await sql(
        "insert into household_members(household_id,user_id) values ($1,$2)",
        [home, unverified],
      );
      await login(unverified);
      await assert.rejects(matches([key]), denied);
      await db.exec("set role anon");
      await assert.rejects(matches([key]), denied);
    },
  );

  await scenario(
    "both income kinds match credits even before the explicit opening",
    null,
    async ({ home, matches, snapshot }) => {
      const keys = [];
      for (const [kind, cents] of [
        ["salary", "200000"],
        ["extra", "15000"],
      ]) {
        const { id, date } = selection();
        await sql("select create_income($1,$2)", [
          home,
          { requestId: uuid(), id, kind, date, cents },
        ]);
        keys.push(
          candidate(selection(kind, cents)),
          candidate(selection("expense", cents)),
        );
      }
      const { revision, today } = await snapshot();
      const date = "2024-04-02";
      await sql("select set_opening($1,$2)", [
        home,
        {
          requestId: uuid(),
          revision,
          today,
          expectedVersion: 0,
          date,
          cents: "0",
        },
      ]);
      await login(member);
      const result = await matches(keys);
      assert.equal(result.openingDate, date);
      assert.equal(result.revision, (await snapshot()).revision);
      assert.deepEqual(
        result.results.map((r) => r.status),
        ["possible", "clear", "possible", "clear"],
      );
    },
  );

  await scenario(
    "only bounded, valid candidate keys are accepted and no previews are stored",
    null,
    async ({ home, matches, stored, state }) => {
      const before = await state();
      const keys = Array.from({ length: 500 }, (_, i) =>
        candidate(selection("expense", String(i + 1))),
      );
      const { results } = await matches(keys);
      assert.deepEqual(
        results,
        keys.map(({ rowId }) => ({ rowId, status: "clear" })),
      );
      const key = keys[0];
      for (const input of [
        null,
        {},
        { candidates: null },
        { candidates: {} },
        { candidates: [null] },
        { candidates: [key], fileName: "private" },
        { candidates: [...keys, candidate(selection())] },
        { candidates: [key, { ...keys[1], rowId: key.rowId }] },
      ]) {
        await assert.rejects(
          sql("select import_matches($1,$2)", [home, input]),
          invalid,
        );
      }
      for (const patch of [
        { sourceToken: "short" },
        { rowId: "bad" },
        { date: "2024-02-30" },
        { date: "04/01/2024" },
        { direction: "refund" },
        { cents: "01" },
        { cents: "1000000000" },
        { cents: "0" },
        { cents: 1 },
        { cents: "1.1" },
        { date: null },
        { rawText: "private" },
      ]) {
        await assert.rejects(matches([{ ...key, ...patch }]), invalid);
      }
      for (const field of Object.keys(key)) {
        const incomplete = { ...key };
        delete incomplete[field];
        await assert.rejects(matches([incomplete]), invalid);
      }
      assert.deepEqual(await state(), before);
      assert.deepEqual(await stored(), { claims: [], receipts: [] });
    },
  );

  await scenario(
    "saved claims outrank corrections, survive deletion and never cross household boundaries",
    writing,
    async ({ home, snapshot, matches, confirm, stored }) => {
      const row = selection();
      const command = confirmation(await snapshot(), [row], 2);
      await login(member);
      const saved = await confirm(command);
      assert.deepEqual(saved, {
        requestId: command.requestId,
        saved: 1,
        skipped: 1,
      });
      await sql(
        "select update_expense($1,$2,1,'2024-04-02','Transport','Bus',4000)",
        [home, row.id],
      );
      const key = candidate(row);
      assert.equal((await matches([key])).results[0].status, "imported");
      await sql("select delete_expense($1,$2,2)", [home, row.id]);
      assert.deepEqual(await confirm(command), saved);
      assert.equal((await snapshot()).statement.rows.length, 0);
      assert.equal((await matches([key])).results[0].status, "imported");
      await assert.rejects(
        confirm(
          confirmation(await snapshot(), [
            { ...row, id: uuid(), distinct: true },
          ]),
        ),
        conflict,
      );
      assert.deepEqual(await stored(), {
        claims: [{ entry_id: row.id, entry_kind: "expense" }],
        receipts: [{ actor_id: member, result: { saved: 1, skipped: 1 } }],
      });
      assert.equal((await matches([key], cedar)).results[0].status, "clear");
      const other = await matches([key], cedar);
      await confirm(confirmation(other, [{ ...row, id: uuid() }]), cedar);
      assert.equal((await matches([key], cedar)).results[0].status, "imported");
      await sql("select remove_member($1,$2)", [home, member]);
      await login(member);
      await assert.rejects(confirm(command), denied);
      await assert.rejects(matches([key]), denied);
    },
  );

  await scenario(
    "mixed selections preserve source order and actor, count skipped rows and replay once",
    writing,
    async ({ snapshot, confirm, state, stored, matches }) => {
      const rows = [
        selection("salary", "200000"),
        selection(),
        selection("extra", "15000"),
      ];
      const command = confirmation(await snapshot(), rows, 5);
      await login(member);
      const saved = await confirm(command);
      assert.deepEqual(saved, {
        requestId: command.requestId,
        saved: 3,
        skipped: 2,
      });
      const after = await state();
      const entries = after.snapshot.statement.rows;
      assert.deepEqual(
        entries.map((row) => row.id),
        rows.map((row) => row.id),
      );
      assert.deepEqual(
        entries.map((row) => row.runningCents),
        ["200000", "197495", "212495"],
      );
      assert.ok(entries.every((row) => row.author === "you"));
      assert.deepEqual(await confirm(command), saved);
      await assert.rejects(
        confirm({ ...command, rows: rows.toReversed() }),
        conflict,
      );
      assert.deepEqual(await state(), after);
      const { claims } = await stored();
      assert.equal(claims.length, 3);
      const keys = rows.map(candidate);
      assert.deepEqual(
        (await matches(keys)).results.map((r) => r.status),
        ["imported", "imported", "imported"],
      );
      assert.equal(
        (await matches([candidate(selection("extra", "200000"))])).results[0]
          .status,
        "possible",
      );
      await assert.rejects(confirm(command), conflict);
    },
  );

  await scenario(
    "manual matches and identical new charges each need individual distinct approval",
    writing,
    async ({ snapshot, purchase, confirm, state, stored }) => {
      await purchase();
      const before = await state();
      const first = selection("expense", "123"),
        second = selection("expense", "123");
      for (const rows of [
        [selection()],
        [first, second],
        [{ ...first, distinct: true }, second],
        [first, { ...second, distinct: true }],
      ]) {
        await assert.rejects(
          confirm(confirmation(before.snapshot, rows)),
          conflict,
        );
        assert.deepEqual(await state(), before);
      }
      assert.deepEqual(await stored(), { claims: [], receipts: [] });
      const rows = [first, second, selection()].map((row) => ({
        ...row,
        distinct: true,
      }));
      await confirm(confirmation(before.snapshot, rows));
      assert.equal((await snapshot()).statement.rows.length, 4);
      assert.equal((await stored()).claims.length, 3);
    },
  );

  await scenario(
    "stale review, invalid selections, repeated sources and count mismatches leave no writes",
    writing,
    async ({ snapshot, confirm, state, stored, purchase }) => {
      const stale = confirmation(await snapshot(), [selection("salary")]);
      await purchase();
      const before = await state();
      await assert.rejects(confirm(stale), conflict);
      const a = selection("salary"),
        b = selection("expense", "21");
      const command = confirmation(before.snapshot, [a, b]);
      await assert.rejects(
        confirm({ ...command, today: "2001-01-01" }),
        conflict,
      );
      for (const patch of [
        { rows: [] },
        { candidateCount: 1 },
        { candidateCount: 501 },
        { rows: [a, { ...b, sourceToken: a.sourceToken }] },
        { rows: [a, { ...b, cents: "0" }] },
        { rows: [a, { ...b, category: "Unknown" }] },
        { rows: [a, { ...b, rawText: "private" }] },
      ]) {
        await assert.rejects(confirm({ ...command, ...patch }), invalid);
      }
      assert.deepEqual(await state(), before);
      assert.deepEqual(await stored(), { claims: [], receipts: [] });
      await confirm(command);
      assert.equal((await stored()).claims.length, 2);
    },
  );

  await scenario(
    "a database error on the second insert rolls back the first row, claims, receipt and counters",
    writing,
    async ({ confirm, state, stored }) => {
      const before = await state();
      const command = confirmation(before.snapshot, [
        selection(),
        selection("salary", "3000"),
      ]);
      await db.exec(`reset role;
      create function public.fail_import_fixture() returns trigger language plpgsql as $$
      begin
        if exists (select 1 from public.expenses where household_id=new.household_id) then
          raise exception 'Fixture failure' using errcode='PT503';
        end if;
        return new;
      end $$;
      create trigger fail_import_fixture before insert on public.income_payments
        for each row execute function public.fail_import_fixture();`);
      await login(owner);
      await assert.rejects(confirm(command), { code: "PT503" });
      assert.deepEqual(await state(), before);
      assert.deepEqual(await stored(), { claims: [], receipts: [] });
      await db.exec(
        "reset role; drop trigger fail_import_fixture on public.income_payments",
      );
      await login(owner);
      assert.equal((await confirm(command)).saved, 2);
    },
  );
});
