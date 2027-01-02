// 003 T006: every entry point that reads or changes household data.
//
// The completeness suite (completeness.test.mjs) fails if this file misses a
// route, server action, protected page, function or table grant, or names one
// that no longer exists. The denial suites drive each entry as a stranger, a
// former member, an unverified member, a revoked session and a dual member
// who mixes households, and compare every answer with a random ID.
//
// Probes receive `target` (a household) and `ids` (records in it). For the
// dual-member check, `target` is the person's own household while `ids` stay
// in the victim household. Probes marked `mixes: false` take no record IDs.

// Request kinds recorded by src/lib/security/guard.ts. Keep in sync with
// `requestKinds` there; the completeness suite compares both lists.
export const requestKinds = [
  "account.snapshot",
  "account.write",
  "account.matches",
  "account.import.confirm",
  "expenses.write",
  "invitations.action",
  "auth.session",
  "budget.save",
  "households.create",
  "page.households",
  "page.budget",
  "page.expenses",
  "page.account",
  "page.account.import",
  "page.invitations",
  "page.invitations.accept",
  "vaults.snapshot",
  "vaults.write",
  "page.vaults",
];

// Account routes export every method and answer 405 to all but POST.
const allMethods = ["POST", "GET", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"];

// Route handlers: file → exported methods and request kind. `public` routes
// read no household data before authenticating and are listed for coverage.
export const routes = {
  "src/app/account/snapshot/route.ts": {
    methods: allMethods,
    kind: "account.snapshot",
    path: "/account/snapshot",
    body: () => ({ view: "summary" }),
  },
  "src/app/account/write/route.ts": {
    methods: allMethods,
    kind: "account.write",
    path: "/account/write",
    body: ({ ids }) => ({
      action: "deleteIncome",
      requestId: crypto.randomUUID(),
      id: ids.income,
      expectedVersion: 1,
    }),
  },
  "src/app/account/matches/route.ts": {
    methods: allMethods,
    kind: "account.matches",
    path: "/account/matches",
    body: () => ({ candidates: [] }),
  },
  "src/app/account/import/confirm/route.ts": {
    methods: allMethods,
    kind: "account.import.confirm",
    path: "/account/import/confirm",
    // Rejected as invalid before the household check, for every caller alike.
    body: () => ({ requestId: crypto.randomUUID(), rows: [] }),
  },
  "src/app/expenses/write/route.ts": {
    methods: ["POST"],
    kind: "expenses.write",
    path: "/expenses/write",
    body: ({ ids }) => ({ action: "delete", id: ids.expense, version: 1 }),
  },
  "src/app/invitations/action/route.ts": {
    methods: ["POST"],
    kind: "invitations.action",
    path: "/invitations/action",
    body: ({ ids }) => ({ action: "remove", id: ids.member }),
  },
  "src/app/vaults/snapshot/route.ts": {
    methods: allMethods,
    kind: "vaults.snapshot",
    path: "/vaults/snapshot",
    body: ({ ids }) => ({ vault: ids.vault }),
  },
  "src/app/vaults/write/route.ts": {
    methods: allMethods,
    kind: "vaults.write",
    path: "/vaults/write",
    body: ({ ids }) => ({
      action: "moveOut",
      requestId: crypto.randomUUID(),
      id: crypto.randomUUID(),
      vault: ids.vault,
      date: new Date().toISOString().slice(0, 10),
      amountCents: "1",
    }),
  },
  "src/app/auth/session/route.ts": {
    methods: ["POST"],
    kind: "auth.session",
    public: "Starts or ends the caller's own session",
  },
  "src/app/auth/callback/route.ts": {
    methods: ["GET"],
    kind: null,
    public: "Exchanges a sign-in code. Reads no household data.",
  },
  // 004 contracts/runtime.md#endpoints
  "src/app/up/route.ts": {
    methods: ["GET"],
    kind: null,
    public: "Container liveness. Touches no database.",
  },
  "src/app/health/route.ts": {
    methods: ["GET"],
    kind: null,
    public: "Calls health_check() anonymously. Reads no household data.",
  },
};

export const serverActions = {
  "src/app/households/actions.ts": {
    exports: ["createHousehold"],
    kind: "households.create",
  },
  "src/app/budget/actions.ts": { exports: ["saveLimit"], kind: "budget.save" },
};

// Pages that call requireUser() and read household data.
export const pages = {
  "src/app/households/page.tsx": "page.households",
  "src/app/budget/page.tsx": "page.budget",
  "src/app/expenses/page.tsx": "page.expenses",
  "src/app/account/page.tsx": "page.account",
  "src/app/account/import/page.tsx": "page.account.import",
  "src/app/invitations/page.tsx": "page.invitations",
  "src/app/invitations/accept/page.tsx": "page.invitations.accept",
  "src/app/vaults/page.tsx": "page.vaults",
};

// Pages that never read household data.
export const publicPages = {
  "src/app/page.tsx": "In-memory sample dashboard",
  "src/app/auth/page.tsx": "Sign-in form",
  "src/app/invitations/join/page.tsx":
    "Stages an invitation token before sign-in",
};

const uuid = () => crypto.randomUUID();
// Opt in to every snapshot section so denial covers the full read.
const statement = { view: "statement", forecast: true, vaults: true };

// Functions executable by `authenticated`, by identity signature. `args`
// returns named arguments, so the PGlite suite and the live Data API suite
// call exactly the same thing.
export const functions = {
  "private.cash_verified()": {
    exempt: "Returns only whether the caller is verified with a live session",
  },
  "private.session_active()": {
    exempt: "Returns only whether the caller's own session is live",
  },
  "public.health_check()": {
    exempt: "Returns true and reads no tables (004 /health)",
  },
  "public.record_denial(kind text)": {
    exempt: "Records only the caller's own denied request kind",
  },
  "public.cash_snapshot(target uuid, query jsonb)": {
    mixes: false,
    args: ({ target }) => ({ target, query: statement }),
  },
  "public.household_month(target uuid)": {
    mixes: false,
    args: ({ target }) => ({ target }),
  },
  "public.monthly_totals(target uuid, period_start date)": {
    mixes: false,
    args: ({ target }) => ({ target, period_start: "2000-01-01" }),
  },
  "public.monthly_category_totals(target uuid, period_start date)": {
    mixes: false,
    args: ({ target }) => ({ target, period_start: "2000-01-01" }),
  },
  "public.preview_opening(target uuid, command jsonb)": {
    mixes: false,
    args: ({ target }) => ({
      target,
      command: { date: "2000-01-01", cents: "100" },
    }),
  },
  "public.set_opening(target uuid, command jsonb)": {
    mixes: false,
    args: ({ target }) => ({
      target,
      command: {
        requestId: uuid(),
        date: "2000-01-01",
        cents: "100",
        expectedVersion: 1,
        revision: "1",
        today: "2000-01-31",
      },
    }),
  },
  "public.set_expectation(target uuid, command jsonb)": {
    mixes: false,
    args: ({ target }) => ({
      target,
      command: {
        requestId: uuid(),
        month: "2000-01",
        cents: "100",
        expectedVersion: 0,
      },
    }),
  },
  "public.create_income(target uuid, command jsonb)": {
    mixes: false,
    args: ({ target }) => ({
      target,
      command: {
        requestId: uuid(),
        id: uuid(),
        date: "2000-01-05",
        kind: "extra",
        cents: "500",
      },
    }),
  },
  "public.update_income(target uuid, command jsonb)": {
    mixes: true,
    args: ({ target, ids }) => ({
      target,
      command: {
        requestId: uuid(),
        id: ids.income,
        date: "2000-01-05",
        kind: "extra",
        cents: "1",
        expectedVersion: 1,
      },
    }),
  },
  "public.delete_income(target uuid, command jsonb)": {
    mixes: true,
    args: ({ target, ids }) => ({
      target,
      command: { requestId: uuid(), id: ids.income, expectedVersion: 1 },
    }),
  },
  "public.create_expense(target uuid, expense_id uuid, purchase_date date, expense_category budget_category, merchant text, cents integer)":
    {
      mixes: false,
      args: ({ target }) => ({
        target,
        expense_id: uuid(),
        purchase_date: "2000-01-06",
        expense_category: "Groceries",
        merchant: "Market",
        cents: 100,
      }),
    },
  "public.update_expense(target uuid, expense_id uuid, expected_version integer, purchase_date date, expense_category budget_category, merchant text, cents integer)":
    {
      mixes: true,
      args: ({ target, ids }) => ({
        target,
        expense_id: ids.expense,
        expected_version: 1,
        purchase_date: "2000-01-06",
        expense_category: "Groceries",
        merchant: "Market",
        cents: 1,
      }),
    },
  "public.delete_expense(target uuid, expense_id uuid, expected_version integer)":
    {
      mixes: true,
      args: ({ target, ids }) => ({
        target,
        expense_id: ids.expense,
        expected_version: 1,
      }),
    },
  "public.import_matches(target uuid, query jsonb)": {
    mixes: false,
    args: ({ target }) => ({
      target,
      query: {
        candidates: [
          {
            rowId: "r1",
            sourceToken: "a".repeat(64),
            date: "2000-01-04",
            direction: "debit",
            cents: "2505",
          },
        ],
      },
    }),
  },
  "public.confirm_import(target uuid, command jsonb)": {
    mixes: false,
    args: ({ target }) => ({
      target,
      command: {
        requestId: uuid(),
        revision: "1",
        today: "2000-01-31",
        rows: [],
      },
    }),
  },
  "public.household_access(target uuid)": {
    mixes: false,
    args: ({ target }) => ({ target }),
  },
  "public.issue_invitation(target uuid, recipient text, token_digest text)": {
    mixes: false,
    args: ({ target }) => ({
      target,
      recipient: "probe@example.test",
      token_digest: "b".repeat(64),
    }),
  },
  // 004 FR-010: owner-only; reveals only whether an address is approved.
  "public.invitee_is_approved(target uuid, recipient text)": {
    mixes: false,
    args: ({ target }) => ({ target, recipient: "probe@example.test" }),
  },
  "public.revoke_invitation(target uuid, invitation_id uuid)": {
    mixes: true,
    args: ({ target, ids }) => ({ target, invitation_id: ids.invitation }),
  },
  "public.remove_member(target uuid, member_id uuid)": {
    mixes: true,
    args: ({ target, ids }) => ({ target, member_id: ids.member }),
  },
  "public.vault_snapshot(target uuid, query jsonb)": {
    mixes: true,
    args: ({ target, ids }) => ({ target, query: { vault: ids.vault } }),
  },
  "public.create_goal_vault(target uuid, command jsonb)": {
    mixes: false,
    args: ({ target }) => ({
      target,
      command: {
        requestId: uuid(),
        id: uuid(),
        name: "Probe",
        category: "other",
        targetCents: "100",
      },
    }),
  },
  "public.update_goal_vault(target uuid, command jsonb)": {
    mixes: true,
    args: ({ target, ids }) => ({
      target,
      command: {
        requestId: uuid(),
        vault: ids.vault,
        expectedVersion: 1,
        targetCents: "1",
      },
    }),
  },
  "public.move_goal_vault(target uuid, command jsonb)": {
    mixes: true,
    args: ({ target, ids }) => ({
      target,
      command: {
        requestId: uuid(),
        id: uuid(),
        vault: ids.vault,
        direction: "out",
        date: "2000-01-08",
        amountCents: "1",
      },
    }),
  },
  "public.update_goal_vault_move(target uuid, command jsonb)": {
    mixes: true,
    args: ({ target, ids }) => ({
      target,
      command: {
        requestId: uuid(),
        move: ids.move,
        expectedVersion: 1,
        date: "2000-01-08",
        amountCents: "1",
      },
    }),
  },
  "public.delete_goal_vault_move(target uuid, command jsonb)": {
    mixes: true,
    args: ({ target, ids }) => ({
      target,
      command: { requestId: uuid(), move: ids.move, expectedVersion: 1 },
    }),
  },
  "public.delete_goal_vault(target uuid, command jsonb)": {
    mixes: true,
    args: ({ target, ids }) => ({
      target,
      command: { requestId: uuid(), vault: ids.vault, expectedVersion: 1 },
    }),
  },
  "public.create_purchase(target uuid, command jsonb)": {
    mixes: true,
    args: ({ target, ids }) => ({
      target,
      command: {
        requestId: uuid(),
        id: uuid(),
        date: "2000-01-10",
        category: "Leisure",
        payee: "Probe",
        amountCents: "1",
        vault: ids.vault,
      },
    }),
  },
  "public.update_purchase(target uuid, command jsonb)": {
    mixes: true,
    args: ({ target, ids }) => ({
      target,
      command: {
        requestId: uuid(),
        id: ids.expense,
        expectedVersion: 1,
        date: "2000-01-10",
        category: "Leisure",
        payee: "Probe",
        amountCents: "1",
        vault: null,
      },
    }),
  },
  "public.close_goal_vault(target uuid, command jsonb)": {
    mixes: true,
    args: ({ target, ids }) => ({
      target,
      command: {
        requestId: uuid(),
        vault: ids.vault,
        expectedVersion: 1,
        disposition: "released",
        holdingCents: "30000",
      },
    }),
  },
  "public.reopen_goal_vault(target uuid, command jsonb)": {
    mixes: true,
    args: ({ target, ids }) => ({
      target,
      command: { requestId: uuid(), vault: ids.vault, expectedVersion: 1 },
    }),
  },
  "public.redeem_invitation_v2(token text)": {
    mixes: false,
    // A real pending Maple token addressed to someone else versus a random one.
    args: ({ ids }) => ({ token: ids.invitationToken }),
  },
  "public.request_step_up(salt text, digest text)": {
    exempt: "Replaces only the caller's own challenge for their own session",
  },
  "public.verify_step_up(code text)": {
    exempt: "Checks only the caller's own challenge for their own session",
  },
  "public.record_sessions_signed_out()": {
    exempt: "Logs only in the caller's own households and drops their grants",
  },
  "public.my_ownership_offers()": {
    exempt: "Lists only offers made to the caller",
  },
  "public.cancel_undelivered_invitation(target uuid, invitation_id uuid)": {
    mixes: true,
    args: ({ target, ids }) => ({ target, invitation_id: ids.invitation }),
  },
  "public.refuse_invitation(token text)": {
    mixes: false,
    args: ({ ids }) => ({ token: ids.invitationToken }),
  },
  "public.leave_household(target uuid)": {
    mixes: false,
    args: ({ target }) => ({ target }),
  },
  "public.offer_ownership(target uuid, member uuid)": {
    mixes: true,
    args: ({ target, ids }) => ({ target, member: ids.member }),
  },
  "public.cancel_ownership(target uuid)": {
    mixes: false,
    args: ({ target }) => ({ target }),
  },
  "public.decline_ownership(target uuid)": {
    mixes: false,
    args: ({ target }) => ({ target }),
  },
  "public.accept_ownership(target uuid)": {
    mixes: false,
    args: ({ target }) => ({ target }),
  },
  "public.household_activity(target uuid, before bigint)": {
    mixes: false,
    args: ({ target }) => ({ target }),
  },
  "public.record_invitation_failure()": {
    exempt: "Records a malformed-token failure against the caller only",
  },
};

// Tables and views granted to `authenticated`, one probe per privilege.
// `match` filters by column, `values` is the row to insert or the update.
export const tables = {
  "public.household_time_zones": {
    exempt: "Public IANA time zone catalog, no household data",
  },
  "public.households": {
    select: ({ target }) => ({ match: { id: target } }),
    insert: ({ ids }) => ({
      values: { id: uuid(), name: "Probe", owner_id: ids.owner },
    }),
  },
  "public.household_members": {
    select: ({ target }) => ({ match: { household_id: target } }),
  },
  "public.budgets": {
    select: ({ target }) => ({ match: { household_id: target } }),
    insert: ({ target }) => ({
      values: {
        household_id: target,
        month: "2000-02-01",
        category: "Groceries",
        limit_cents: 1,
      },
    }),
    update: ({ target }) => ({
      match: { household_id: target },
      values: { limit_cents: 1 },
    }),
    delete: ({ target }) => ({ match: { household_id: target } }),
  },
  "public.expenses": {
    select: ({ target }) => ({ match: { household_id: target } }),
    insert: ({ target }) => ({
      values: {
        household_id: target,
        spent_on: "2000-01-07",
        category: "Groceries",
        payee: "Probe",
        amount_cents: 1,
      },
    }),
  },
  "public.account_openings": {
    select: ({ target }) => ({ match: { household_id: target } }),
  },
  "public.income_payments": {
    select: ({ target }) => ({ match: { household_id: target } }),
  },
  "public.salary_expectations": {
    select: ({ target }) => ({ match: { household_id: target } }),
  },
  "public.goal_vaults": {
    select: ({ target }) => ({ match: { household_id: target } }),
  },
  "public.goal_vault_moves": {
    select: ({ target }) => ({ match: { household_id: target } }),
  },
  "public.goal_vault_holdings": {
    select: ({ target }) => ({ match: { household_id: target } }),
  },
  "public.household_accounts": {
    select: ({ target }) => ({ match: { household_id: target } }),
  },
  "public.cash_state": {
    select: ({ target }) => ({ match: { household_id: target } }),
  },
};

// Build SQL for a probe (PGlite suite). Values are always bound parameters.
export function functionSql(signature, args) {
  const name = signature.slice(0, signature.indexOf("("));
  const entries = Object.entries(args);
  return [
    `select * from ${name}(${entries.map(([k], i) => `${k} => $${i + 1}`).join(", ")})`,
    entries.map(([, v]) => v),
  ];
}

export function tableSql(table, privilege, { match = {}, values = {} }) {
  const params = [];
  const bind = (v) => {
    params.push(v);
    return `$${params.length}`;
  };
  const where = Object.entries(match)
    .map(([k, v]) => `${k} = ${bind(v)}`)
    .join(" and ");
  switch (privilege) {
    case "select":
      return [`select * from ${table} where ${where}`, params];
    case "insert": {
      const keys = Object.keys(values);
      const placeholders = keys.map((k) => bind(values[k]));
      return [
        `insert into ${table}(${keys.join(",")}) values (${placeholders.join(",")})`,
        params,
      ];
    }
    case "update": {
      const set = Object.entries(values)
        .map(([k, v]) => `${k} = ${bind(v)}`)
        .join(", ");
      return [`update ${table} set ${set} where ${where}`, params];
    }
    case "delete":
      return [`delete from ${table} where ${where}`, params];
  }
  throw new Error("Unknown privilege");
}
