import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { checked, localClient, signIn, stepUp } from "./local-client.mjs";

// Exercise the live Data API as ordinary users, without a service key or SQL fixtures.
const owner = localClient(),
  guest = localClient(),
  anonymous = localClient(),
  stranger = localClient(),
  switcher = localClient(),
  unverified = localClient();
const recipient = `member-${randomUUID()}@example.test`;
const period_start = "2024-04-01";

async function seed(client, name, cents) {
  const { id: target } = checked(
    await client.from("households").insert({ name }).select("id").single(),
  );
  const limit = {
    household_id: target,
    category: "Groceries",
    month: period_start,
    limit_cents: 60000,
  };
  checked(await client.from("budgets").insert(limit));
  const purchase = {
    target,
    expense_id: randomUUID(),
    purchase_date: "2024-04-30",
    expense_category: "Groceries",
    merchant: "Market",
    cents,
  };
  checked(await client.rpc("create_expense", purchase));
  return { target, limit, purchase };
}

async function cannotChange(client, purchase) {
  const edit = { ...purchase, cents: 1, expected_version: 1 };
  const { target, expense_id } = purchase;
  assert.equal((await client.rpc("update_expense", edit)).status, 409);
  assert.equal(
    (
      await client.rpc("delete_expense", {
        target,
        expense_id,
        expected_version: 1,
      })
    ).status,
    409,
  );
}

async function cannotManage(client, { target, limit }) {
  assert.equal(
    (await client.from("budgets").insert({ ...limit, category: "Transport" }))
      .error?.code,
    "42501",
  );
  for (const write of [
    client.from("budgets").update({ limit_cents: 1 }),
    client.from("budgets").delete(),
  ]) {
    assert.equal(
      checked(await write.eq("household_id", target).select("category")).length,
      0,
    );
  }
  assert.equal(
    (await client.rpc("household_access", { target })).error?.code,
    "42501",
  );
}

async function isolated(client, home) {
  const { target, purchase } = home;
  for (const table of [
    "households",
    "household_members",
    "budgets",
    "expenses",
  ]) {
    const column = table === "households" ? "id" : "household_id";
    assert.equal(
      checked(await client.from(table).select("*").eq(column, target)).length,
      0,
    );
  }
  for (const rpc of ["monthly_totals", "monthly_category_totals"]) {
    assert.equal(
      checked(await client.rpc(rpc, { target, period_start })).length,
      0,
    );
  }
  assert.equal(
    checked(await client.rpc("household_month", { target })).length,
    0,
  );
  assert.equal(
    (
      await client.rpc("create_expense", {
        ...purchase,
        expense_id: randomUUID(),
      })
    ).error?.code,
    "42501",
  );
  await cannotChange(client, purchase);
  await cannotManage(client, home);
}

// T048. Error bodies must name a safe code only, never household values.
const PRIVATE = [
  "Maple",
  "Cedar",
  "Market",
  "Payroll",
  "2505",
  "200000",
  "25.05",
];
const april = { view: "statement", month: "2024-04", page: 1, forecast: true };
const rpcs = [
  "cash_snapshot",
  "preview_opening",
  "set_opening",
  "set_expectation",
  "create_income",
  "update_income",
  "delete_income",
  "import_matches",
  "confirm_import",
];
const tables = [
  "account_openings",
  "income_payments",
  "salary_expectations",
  "cash_state",
];

async function refused(request, code = "42501") {
  const { data, error } = await request;
  assert.equal(data, null);
  assert.equal(error?.code, code);
  const text = [error.message, error.details, error.hint].join(" ");
  for (const marker of PRIVATE)
    assert.ok(!text.includes(marker), "Error text exposed household data");
}

const hex = () => randomBytes(32).toString("hex");
const payroll = (fields = {}) => ({
  requestId: randomUUID(),
  id: randomUUID(),
  date: "2024-04-05",
  kind: "salary",
  cents: "200000",
  description: "Payroll",
  ...fields,
});
const candidate = (sourceToken, fields = {}) => ({
  rowId: randomUUID(),
  sourceToken,
  date: "2024-04-05",
  direction: "credit",
  cents: "200000",
  ...fields,
});
const snapshot = (client, target, query = april) =>
  client.rpc("cash_snapshot", { target, query });

// Every new read and write is denied, with no rows, to a non-member.
async function cashDenied(client, target) {
  assert.equal(checked(await snapshot(client, target)), null);
  assert.equal(
    checked(await snapshot(client, target, { view: "summary" })),
    null,
  );
  for (const table of tables)
    assert.equal(
      checked(await client.from(table).select("*").eq("household_id", target))
        .length,
      0,
    );
  await refused(
    client.rpc("preview_opening", {
      target,
      command: { date: "2024-04-01", cents: "0" },
    }),
  );
  await refused(
    client.rpc("set_expectation", {
      target,
      command: {
        requestId: randomUUID(),
        month: "2024-05",
        cents: "0",
        expectedVersion: 0,
      },
    }),
  );
  await refused(client.rpc("create_income", { target, command: payroll() }));
  await refused(
    client.rpc("import_matches", {
      target,
      query: { candidates: [candidate(hex())] },
    }),
  );
}

async function cashScenarios(member_id) {
  const [a, b] = this;
  const strangerEmail = `stranger-${randomUUID()}@example.test`;
  await signIn(stranger, strangerEmail);

  // Anonymous callers reach no new function or table.
  for (const name of rpcs)
    assert.ok(
      ["42501", "PGRST202"].includes(
        (
          await anonymous.rpc(name, {
            target: a.target,
            query: april,
            command: {},
          })
        ).error?.code,
      ),
      "Anonymous " + name + " was not refused",
    );
  for (const table of tables) await refused(anonymous.from(table).select("*"));
  // Private metadata is never exposed through the Data API.
  for (const table of ["cash_requests", "import_sources"])
    assert.ok(
      (await owner.from(table).select("*")).error,
      "Private table exposed",
    );

  // Forecast expectations follow the household's real calendar month.
  const { today } = checked(
    await snapshot(owner, a.target, { view: "summary" }),
  );
  const following = new Date(
    Date.UTC(+today.slice(0, 4), +today.slice(5, 7), 1),
  )
    .toISOString()
    .slice(0, 7);

  // Two households hold identical transaction details.
  for (const [client, home] of [
    [owner, a],
    [guest, b],
  ]) {
    checked(
      await client.rpc("create_income", {
        target: home.target,
        command: payroll(),
      }),
    );
    checked(
      await client.rpc("set_expectation", {
        target: home.target,
        command: {
          requestId: randomUUID(),
          month: following,
          cents: "200000",
          expectedVersion: 0,
        },
      }),
    );
  }
  checked(
    await guest.rpc("create_expense", {
      ...b.purchase,
      expense_id: randomUUID(),
      cents: 2505,
    }),
  );
  const maple = checked(await snapshot(owner, a.target));
  const cedar = checked(await snapshot(guest, b.target));
  const ids = (view) => new Set(view.statement.rows.map((row) => row.id));
  assert.ok([...ids(maple)].every((id) => !ids(cedar).has(id)));
  assert.equal(maple.forecast.expectations.next.cents, "200000");

  // Strangers, and each household owner on the other household, see nothing.
  await cashDenied(stranger, a.target);
  await cashDenied(stranger, b.target);
  await cashDenied(owner, b.target);

  // A claim in one household never marks the other's identical entry imported.
  const token = hex();
  const cedarReview = checked(
    await guest.rpc("import_matches", {
      target: b.target,
      query: { candidates: [candidate(token)] },
    }),
  );
  assert.equal(cedarReview.results[0].status, "possible");
  const row = {
    id: randomUUID(),
    sourceToken: token,
    date: "2024-04-05",
    cents: "200000",
    kind: "salary",
    description: "Payroll",
    distinct: true,
  };
  checked(
    await guest.rpc("confirm_import", {
      target: b.target,
      command: {
        requestId: randomUUID(),
        revision: cedarReview.revision,
        today: cedarReview.today,
        candidateCount: 1,
        rows: [row],
      },
    }),
  );
  const again = checked(
    await guest.rpc("import_matches", {
      target: b.target,
      query: { candidates: [candidate(token)] },
    }),
  );
  assert.equal(again.results[0].status, "imported");
  const elsewhere = checked(
    await owner.rpc("import_matches", {
      target: a.target,
      query: { candidates: [candidate(token)] },
    }),
  );
  assert.equal(elsewhere.results[0].status, "possible");

  // Re-admit the guest as a member of Maple.
  const invite = hex();
  checked(
    await owner.rpc("issue_invitation", {
      target: a.target,
      recipient,
      token_digest: createHash("sha256").update(invite).digest("hex"),
    }),
  );
  checked(await guest.rpc("redeem_invitation_v2", { token: invite }));
  const shared = checked(await snapshot(guest, a.target));
  assert.deepEqual(shared.forecast, maple.forecast);

  // Members record their own income but control nothing owner-only.
  const own = payroll({
    kind: "extra",
    cents: "5000",
    description: "Freelance",
  });
  checked(await guest.rpc("create_income", { target: a.target, command: own }));
  const ownerPayment = maple.statement.rows.find(
    (entry) => entry.kind === "salary",
  );
  await refused(
    guest.rpc("update_income", {
      target: a.target,
      command: { ...payroll({ id: ownerPayment.id }), expectedVersion: 1 },
    }),
  );
  await refused(
    guest.rpc("set_expectation", {
      target: a.target,
      command: {
        requestId: randomUUID(),
        month: following,
        cents: "1",
        expectedVersion: 1,
      },
    }),
  );
  const preview = checked(
    await owner.rpc("preview_opening", {
      target: a.target,
      command: { date: "2024-04-01", cents: "0" },
    }),
  );
  await refused(
    guest.rpc("set_opening", {
      target: a.target,
      command: {
        requestId: randomUUID(),
        date: "2024-04-01",
        cents: "0",
        expectedVersion: preview.version,
        revision: preview.revision,
        today: preview.today,
      },
    }),
  );
  for (const table of tables)
    await refused(guest.from(table).insert({ household_id: a.target }));
  await refused(
    guest
      .from("income_payments")
      .update({ amount_cents: 1 })
      .eq("household_id", a.target)
      .select(),
  );

  // A switched session never reuses the previous user's view or validator.
  await signIn(switcher, recipient.replace("member-", "switch-"));
  assert.equal(checked(await snapshot(switcher, a.target)), null);
  const current = checked(await snapshot(guest, a.target));
  const known = {
    ...april,
    pageUserId: member_id,
    household: a.target,
    revision: current.revision,
    today: current.today,
  };
  assert.deepEqual(
    checked(await snapshot(guest, a.target, { ...april, known })),
    { unchanged: true },
  );
  assert.equal(
    checked(await snapshot(switcher, a.target, { ...april, known })),
    null,
  );
  await switcher.auth.signOut({ scope: "local" });
  await signIn(switcher, strangerEmail);
  await cashDenied(switcher, a.target);

  // Removal during a review blocks confirmation and every later read.
  const review = checked(
    await guest.rpc("import_matches", {
      target: a.target,
      query: { candidates: [candidate(hex(), { cents: "777" })] },
    }),
  );
  await stepUp(owner);
  checked(await owner.rpc("remove_member", { target: a.target, member_id }));
  await refused(
    guest.rpc("confirm_import", {
      target: a.target,
      command: {
        requestId: randomUUID(),
        revision: review.revision,
        today: review.today,
        candidateCount: 1,
        rows: [
          {
            ...row,
            id: randomUUID(),
            sourceToken: hex(),
            cents: "777",
            distinct: false,
          },
        ],
      },
    }),
  );
  assert.equal(
    checked(await snapshot(guest, a.target, { ...april, known })),
    null,
  );
  await cashDenied(guest, a.target);
  // The removed member's confirmed income keeps its attribution for the owner.
  const after = checked(await snapshot(owner, a.target));
  assert.ok(
    after.statement.rows.some(
      (entry) => entry.id === own.id && entry.author.startsWith("member "),
    ),
  );
  assert.ok(!after.statement.rows.some((entry) => entry.changeCents === "777"));

  // An unverified sign-up gets no session and stays anonymous.
  const { data } = await unverified.auth.signUp({
    email: `unverified-${randomUUID()}@example.test`,
    password: hex(),
  });
  assert.equal(data.session, null);
  await refused(unverified.from("salary_expectations").select("*"));
  assert.ok(
    (await unverified.rpc("cash_snapshot", { target: a.target, query: april }))
      .error,
  );
}

async function totals(client, target, spent) {
  const result = checked(
    await client.rpc("monthly_totals", { target, period_start }).single(),
  );
  assert.equal(result.spent_cents, String(spent));
  assert.equal(result.planned_cents, "60000");
}

try {
  await signIn(owner, `owner-${randomUUID()}@example.test`);
  await signIn(guest, recipient);
  const a = await seed(owner, "Maple", 2505);
  const b = await seed(guest, "Cedar", 1300);
  const { target } = a;
  assert.equal(
    (await anonymous.from("expenses").select("id")).error?.code,
    "42501",
  );
  assert.equal(
    (await anonymous.rpc("monthly_totals", { target, period_start })).error
      ?.code,
    "42501",
  );
  await isolated(owner, b);
  await isolated(guest, a);
  const member_id = checked(await guest.auth.getUser()).user.id;
  assert.equal(
    (
      await guest
        .from("household_members")
        .insert({ household_id: target, user_id: member_id })
    ).error?.code,
    "42501",
  );
  const token = randomBytes(32).toString("hex");
  checked(
    await owner.rpc("issue_invitation", {
      target,
      recipient,
      token_digest: createHash("sha256").update(token).digest("hex"),
    }),
  );
  checked(await guest.rpc("redeem_invitation_v2", { token }));
  await cannotManage(guest, a);
  await cannotChange(guest, a.purchase);
  const mine = { ...a.purchase, expense_id: randomUUID(), cents: 100 };
  checked(await guest.rpc("create_expense", mine));
  await totals(guest, target, 2605);
  await totals(guest, b.target, 1300);
  await stepUp(owner);
  checked(await owner.rpc("remove_member", { target, member_id }));
  await isolated(guest, a);
  await cannotChange(guest, mine);
  await totals(owner, target, 2605);
  await totals(guest, b.target, 1300);
  assert.equal(checked(await guest.from("expenses").select("id")).length, 1);
  await cashScenarios.call([a, b], member_id);
  console.log(
    "Live two-household isolation, member permissions, post-removal access and cash, forecast and import authorization passed.",
  );
} finally {
  await Promise.all(
    [owner, guest, stranger, switcher].map((client) =>
      client.auth.signOut({ scope: "local" }),
    ),
  );
}
