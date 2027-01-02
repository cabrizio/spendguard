import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { loadCashSnapshot, runCashCommand } from "../cash-adapters.mjs";
import { withCashFixtures } from "./cash-fixtures.mjs";
import { checked, localClient, stepUp } from "./local-client.mjs";

const date = "2024-04-01";
const payment = () => ({
  id: uuid(),
  requestId: uuid(),
  date,
  kind: "extra",
  cents: "15000",
});

// Use only the caller's publishable-key client, including for verification.
function ledger({ client }, target) {
  const rpc = (name, command) => client.rpc(name, { target, command });
  return {
    snapshot: (query) => client.rpc("cash_snapshot", { target, query }),
    create: (command) => rpc("create_income", command),
    update: (command) => rpc("update_income", command),
    remove: (command) => rpc("delete_income", command),
    preview: (proposal) => rpc("preview_opening", proposal),
    confirm: (command) => rpc("set_opening", command),
    async read(table, columns) {
      return checked(
        await client.from(table).select(columns).eq("household_id", target),
      );
    },
    async revision() {
      return checked(
        await client
          .from("cash_state")
          .select("revision")
          .eq("household_id", target)
          .single(),
      ).revision;
    },
    async income(id) {
      return checked(
        await client
          .from("income_payments")
          .select("id,amount_cents,created_by,created_at,save_order,version")
          .eq("household_id", target)
          .eq("id", id)
          .maybeSingle(),
      );
    },
  };
}

// Never print full API responses, identifiers or payment details on failure.
function same(actual, expected) {
  assert.ok(isDeepStrictEqual(actual, expected), "Expected identical records");
}

function denied(response) {
  assert.equal(response.error?.code, "42501");
  assert.ok(response.data === null);
}

function conflict(response) {
  assert.equal(response.status, 409);
  assert.equal(response.error?.code, "PT409");
}

function purchase({ client }, household_id) {
  return client
    .from("expenses")
    .insert({
      household_id,
      spent_on: date,
      payee: "Market",
      category: "Groceries",
      amount_cents: 2505,
    })
    .select("created_by,save_order")
    .single();
}

async function directWrites(actor, target, table, values) {
  const source = () => actor.client.from(table);
  denied(await source().insert({ household_id: target, ...values }));
  denied(await source().update(values).eq("household_id", target));
  denied(await source().delete().eq("household_id", target));
}

test("cash ledger through the local Data API", async (t) => {
  await withCashFixtures(async ({ maple, cedar }) => {
    const { id: target, owner, member, formerMember, stranger } = maple;
    const anonymous = { client: localClient() };
    const outsiders = [formerMember, stranger, cedar.owner, cedar.member];
    const ownerLedger = ledger(owner, target);
    const memberLedger = ledger(member, target);

    await t.test(
      "independent purchases share order and revision without exposing household state",
      async () => {
        const before = await ownerLedger.revision();
        const [a, b] = (
          await Promise.all([purchase(owner, target), purchase(member, target)])
        ).map(checked);
        assert.ok(a.created_by === owner.id && b.created_by === member.id);
        assert.deepEqual([a.save_order, b.save_order].sort(), [1, 2]);
        assert.equal(await memberLedger.revision(), before + 2);
        assert.equal(await ownerLedger.revision(), before + 2);
        for (const actor of [owner, member]) {
          await directWrites(actor, target, "cash_state", {
            last_order: 0,
            revision: 0,
          });
          const receipt = await actor.client
            .schema("private")
            .from("cash_requests")
            .select("request_id");
          assert.ok(["PGRST106", "42501"].includes(receipt.error?.code));
        }
        for (const actor of outsiders) {
          assert.equal(
            (await ledger(actor, target).read("cash_state", "revision")).length,
            0,
          );
          denied(await purchase(actor, target));
        }
        denied(await anonymous.client.from("cash_state").select("revision"));
        assert.equal(await ownerLedger.revision(), before + 2);
      },
    );

    await t.test(
      "revocation closes an active session to ledger writes and conditional reads",
      async () => {
        const { id, owner, member } = cedar;
        const reader = ledger(owner, id);
        const before = await reader.revision();
        checked(await purchase(member, id));
        const account = ledger(member, id);
        const query = { view: "statement", month: "2024-04", page: 1 };
        const first = checked(await account.snapshot(query));
        assert.ok(first.cashCents === "-2505");
        assert.ok(first.statement.rows[0].author === "you");
        const known = {
          ...query,
          household: id,
          pageUserId: member.id,
          revision: first.revision,
          today: first.today,
        };
        same(checked(await account.snapshot({ ...query, known })), {
          unchanged: true,
        });
        const shared = checked(await reader.snapshot({ ...query, known }));
        assert.ok(shared.statement.rows[0].author.startsWith("member "));
        denied(await ledger(anonymous, id).snapshot(query));
        await stepUp(owner.client);
        const [write, removal] = await Promise.all([
          purchase(member, id),
          owner.client.rpc("remove_member", {
            target: id,
            member_id: member.id,
          }),
        ]);
        checked(removal);
        // Either lock order is valid. Only an insert committed before removal
        // may advance the revision or leave a second expense behind.
        if (write.error) denied(write);
        else assert.ok(checked(write).created_by === member.id);
        const count = write.error ? 1 : 2;
        denied(await purchase(member, id));
        assert.ok(
          checked(await account.snapshot({ ...query, known })) === null,
        );
        assert.equal(
          (await ledger(member, id).read("cash_state", "revision")).length,
          0,
        );
        const purchases = await reader.read("expenses", "created_by");
        assert.equal(purchases.length, count);
        assert.ok(purchases.every((row) => row.created_by === member.id));
        assert.equal(await reader.revision(), before + count);
      },
    );

    await t.test(
      "opening and income tables deny direct writes even by the owner",
      async () => {
        const before = await ownerLedger.revision();
        for (const actor of [owner, member]) {
          await directWrites(actor, target, "account_openings", {
            effective_on: date,
            amount_cents: 1,
          });
          await directWrites(actor, target, "income_payments", {
            received_on: date,
            kind: "extra",
            amount_cents: 1,
          });
          denied(
            await actor.client.from("income_payments").insert({
              household_id: target,
              id: uuid(),
              received_on: date,
              kind: "salary",
              amount_cents: 1,
              created_by: owner.id,
              save_order: 1,
              version: 2,
            }),
          );
        }
        for (const table of ["account_openings", "income_payments"]) {
          denied(await anonymous.client.from(table).select("household_id"));
          assert.equal(
            (await memberLedger.read(table, "household_id")).length,
            0,
          );
        }
        assert.equal(await ownerLedger.revision(), before);
      },
    );

    await t.test(
      "concurrent income edits commit one version and replay after deletion cannot restore it",
      async () => {
        const before = await ownerLedger.revision();
        const original = payment();
        const [created, retry] = (
          await Promise.all([
            memberLedger.create(original),
            memberLedger.create(original),
          ])
        ).map(checked);
        same(retry, created);
        assert.equal(created.version, 1);
        const first = await ownerLedger.income(original.id);
        assert.ok(first?.created_by === member.id);
        assert.equal(first.version, 1);
        assert.equal(await memberLedger.revision(), before + 1);

        const editors = [ownerLedger, memberLedger];
        const changes = ["12000", "14500"].map((cents) => ({
          ...original,
          requestId: uuid(),
          expectedVersion: 1,
          cents,
        }));
        const results = await Promise.all(
          editors.map((editor, i) => editor.update(changes[i])),
        );
        assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
        const winner = results.findIndex((r) => !r.error);
        conflict(results[1 - winner]);
        const edited = checked(results[winner]);
        assert.equal(edited.version, 2);
        const row = await memberLedger.income(original.id);
        same(row, {
          ...first,
          version: 2,
          amount_cents: Number(changes[winner].cents),
        });
        same(await ownerLedger.income(original.id), row);
        assert.equal(await ownerLedger.revision(), before + 2);

        const deletion = {
          id: original.id,
          requestId: uuid(),
          expectedVersion: 2,
        };
        conflict(
          await memberLedger.remove({
            ...deletion,
            requestId: uuid(),
            expectedVersion: 1,
          }),
        );
        const removed = checked(await ownerLedger.remove(deletion));
        assert.equal(removed.version, null);
        assert.equal(await memberLedger.revision(), before + 3);
        same(checked(await memberLedger.create(original)), created);
        same(checked(await editors[winner].update(changes[winner])), edited);
        same(checked(await ownerLedger.remove(deletion)), removed);
        conflict(await memberLedger.create({ ...original, cents: "1" }));
        assert.ok((await ownerLedger.income(original.id)) === null);
        assert.equal(await memberLedger.revision(), before + 3);
      },
    );

    await t.test(
      "opening review expires on another session's purchase, date change or competing confirmation",
      async () => {
        const proposal = { date, cents: "50000" };
        const review = async (choice = proposal) => {
          const { version, revision, today } = checked(
            await ownerLedger.preview(choice),
          );
          return {
            ...choice,
            expectedVersion: version,
            revision,
            today,
            requestId: uuid(),
          };
        };
        const before = await ownerLedger.revision();
        const stale = await review();
        assert.equal(stale.revision, String(before));
        assert.equal(stale.expectedVersion, 0);
        denied(await memberLedger.preview(proposal));
        denied(await memberLedger.confirm(stale));
        assert.equal(await ownerLedger.revision(), before);
        checked(await purchase(member, target));
        conflict(await ownerLedger.confirm(stale));
        assert.equal(
          (await memberLedger.read("account_openings", "version")).length,
          0,
        );
        const fresh = await review();
        assert.equal(fresh.revision, String(before + 1));
        conflict(
          await ownerLedger.confirm({
            ...fresh,
            requestId: uuid(),
            today: "2020-01-01",
          }),
        );
        const competing = await review({ date, cents: "-1000" });
        const results = await Promise.all([
          ownerLedger.confirm(fresh),
          ownerLedger.confirm(competing),
        ]);
        assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
        conflict(results.find((r) => r.error));
        const winner = results[0].error ? competing : fresh;
        same(
          checked(await ownerLedger.confirm(winner)),
          checked(results.find((r) => !r.error)),
        );
        assert.equal(await memberLedger.revision(), before + 2);
        const openings = await memberLedger.read(
          "account_openings",
          "effective_on,amount_cents,version",
        );
        same(openings, [
          {
            effective_on: date,
            amount_cents: Number(winner.cents),
            version: 1,
          },
        ]);
        for (const actor of outsiders) {
          assert.equal(
            (await ledger(actor, target).read("account_openings", "version"))
              .length,
            0,
          );
          denied(await ledger(actor, target).preview(proposal));
        }
      },
    );

    await t.test(
      "typed adapters preserve receipts, scoped refreshes and household aliases",
      async () => {
        const scope = (actor) => ({
          client: actor.client,
          household: target,
          userId: actor.id,
        });
        const read = (actor, input) =>
          loadCashSnapshot({ ...scope(actor), input });
        const write = (actor, input) =>
          runCashCommand({ ...scope(actor), input });
        const proposal = { date: "2024-05-01", cents: "-500" };
        const preview = checked(
          await write(owner, { action: "previewOpening", ...proposal }),
        );
        const confirm = {
          action: "setOpening",
          ...proposal,
          requestId: uuid(),
          expectedVersion: preview.version,
          revision: preview.revision,
          today: preview.today,
        };
        denied(await write(member, confirm));
        const opening = checked(await write(owner, confirm));
        same(checked(await write(owner, confirm)), opening);
        const create = {
          action: "createIncome",
          ...payment(),
          date: proposal.date,
        };
        const receipt = checked(await write(member, create));
        same(checked(await write(member, create)), receipt);
        const query = { view: "statement", month: "2024-05", page: 1 };
        const view = checked(await read(owner, query));
        assert.ok(view.cashCents === "14500");
        assert.ok(view.statement.rows[0].author.startsWith("member "));
        assert.ok(view.statement.rows[0].description === null);
        const known = {
          ...query,
          household: target,
          pageUserId: owner.id,
          revision: view.revision,
          today: view.today,
        };
        same(await read(owner, { ...query, known }), { unchanged: true });
        const self = checked(await read(member, { ...query, known }));
        assert.ok(self.statement.rows[0].author === "you");
        const edit = {
          ...create,
          action: "updateIncome",
          requestId: uuid(),
          expectedVersion: receipt.version,
          kind: "salary",
          cents: "16000",
        };
        const edited = checked(await write(owner, edit));
        assert.equal(
          (await write(owner, { ...edit, requestId: uuid() })).error?.code,
          "PT409",
        );
        const changed = checked(await read(owner, { ...query, known }));
        assert.ok(changed.statement.salaryCents === "16000");
        const deletion = {
          action: "deleteIncome",
          id: create.id,
          requestId: uuid(),
          expectedVersion: edited.version,
        };
        assert.ok(checked(await write(member, deletion)).version === null);
        const summary = checked(await read(member, { view: "summary" }));
        assert.ok(summary.cashCents === "-500");
        denied(await read(stranger, query));
      },
    );

    await t.test(
      "member edits are creator-only and removal blocks retries of previously authorized commands",
      async () => {
        const ownerPayment = payment();
        const memberPayment = payment();
        const before = await ownerLedger.revision();
        const [ownerReceipt, memberReceipt] = (
          await Promise.all([
            ownerLedger.create(ownerPayment),
            memberLedger.create(memberPayment),
          ])
        ).map(checked);
        assert.equal(ownerReceipt.version, 1);
        assert.equal(memberReceipt.version, 1);
        const ownerRow = await memberLedger.income(ownerPayment.id);
        const memberRow = await ownerLedger.income(memberPayment.id);
        assert.ok(
          ownerRow?.created_by === owner.id &&
            memberRow?.created_by === member.id,
        );
        assert.ok(ownerRow.save_order !== memberRow.save_order);
        const revision = await ownerLedger.revision();
        assert.equal(revision, before + 2);
        const edit = {
          ...ownerPayment,
          cents: "1",
          requestId: uuid(),
          expectedVersion: 1,
        };
        const remove = {
          id: ownerPayment.id,
          requestId: uuid(),
          expectedVersion: 1,
        };
        denied(await memberLedger.update(edit));
        denied(await memberLedger.remove(remove));
        for (const actor of outsiders) {
          const external = ledger(actor, target);
          assert.equal(
            (await external.read("income_payments", "id")).length,
            0,
          );
          denied(await external.create(payment()));
          denied(await external.update(edit));
          denied(await external.remove(remove));
        }
        denied(await ledger(anonymous, target).create(payment()));
        await stepUp(owner.client);
        checked(
          await owner.client.rpc("remove_member", {
            target,
            member_id: member.id,
          }),
        );
        denied(await memberLedger.create(memberPayment));
        denied(
          await memberLedger.update({
            ...edit,
            id: memberPayment.id,
            requestId: uuid(),
          }),
        );
        denied(
          await memberLedger.remove({
            ...remove,
            id: memberPayment.id,
            requestId: uuid(),
          }),
        );
        assert.equal(
          (await memberLedger.read("income_payments", "id")).length,
          0,
        );
        same(await ownerLedger.income(ownerPayment.id), ownerRow);
        same(await ownerLedger.income(memberPayment.id), memberRow);
        assert.equal(await ownerLedger.revision(), revision);
      },
    );
  });
});
