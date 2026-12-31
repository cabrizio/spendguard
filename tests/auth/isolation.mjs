import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { functions, routes, tables } from "../isolation/entry-points.mjs";
import { checked, localClient, signIn } from "./local-client.mjs";
import { withVaultFixtures } from "./vault-fixtures.mjs";

// 003 T009: the live counterpart of tests/isolation/denial.test.mjs. Drives
// every manifest entry through the direct Data API and every household route
// through the running app (npm run dev:local) as a stranger, a former member,
// a revoked session and a dual member, using real Maple IDs. Each answer must
// match the answer for a random ID, and Maple must be unchanged.
const app = "http://127.0.0.1:3000";
const api = "http://127.0.0.1:54321";

// Encode a live session as the app's HTTP-only Supabase cookies.
async function cookieHeader(client) {
  const {
    data: { session },
  } = await client.auth.getSession();
  const jar = new Map();
  const server = createServerClient(api, client.supabaseKey, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies) =>
        cookies.forEach(({ name, value }) => jar.set(name, value)),
    },
  });
  checked(
    await server.auth.setSession({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    }),
  );
  return [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
}

async function seed({ maple, sam }) {
  const expense = randomUUID();
  const income = randomUUID();
  checked(
    await sam.client.rpc("create_expense", {
      target: maple,
      expense_id: expense,
      purchase_date: new Date().toISOString().slice(0, 10),
      expense_category: "Groceries",
      merchant: "Market",
      cents: 2505,
    }),
  );
  checked(
    await sam.client.rpc("create_income", {
      target: maple,
      command: {
        requestId: randomUUID(),
        id: income,
        date: new Date().toISOString().slice(0, 10),
        kind: "salary",
        cents: "200000",
      },
    }),
  );
  const token = randomBytes(32).toString("hex");
  const invitation = checked(
    await sam.client.rpc("issue_invitation", {
      target: maple,
      recipient: `guest-${randomUUID()}@example.test`,
      token_digest: createHash("sha256").update(token).digest("hex"),
    }),
  );
  const vault = randomUUID();
  const move = randomUUID();
  checked(
    await sam.client.rpc("create_goal_vault", {
      target: maple,
      command: {
        requestId: randomUUID(),
        id: vault,
        name: "Holiday",
        category: "holiday",
        targetCents: "120000",
      },
    }),
  );
  checked(
    await sam.client.rpc("move_goal_vault", {
      target: maple,
      command: {
        requestId: randomUUID(),
        id: move,
        vault,
        direction: "in",
        date: new Date().toISOString().slice(0, 10),
        amountCents: "30000",
      },
    }),
  );
  return { expense, income, invitation, token, vault, move };
}

async function fingerprint(owner, household) {
  const state = checked(
    await owner.client
      .from("cash_state")
      .select("revision,last_order")
      .eq("household_id", household)
      .single(),
  );
  const members = checked(
    await owner.client.rpc("household_access", { target: household }),
  );
  return { state, members: members.map((m) => m.entry_id).sort() };
}

async function dataApi(client, entry) {
  const { data, error, status } = await entry(client);
  return { status, code: error?.code ?? null, data: data ?? null };
}

function functionCall(signature, args) {
  const name = signature.slice(
    signature.indexOf(".") + 1,
    signature.indexOf("("),
  );
  return (client) => client.rpc(name, args);
}

function tableCall(table, privilege, { match = {}, values = {} }) {
  const name = table.slice(table.indexOf(".") + 1);
  return (client) => {
    const from = client.from(name);
    if (privilege === "select") return from.select("*").match(match);
    if (privilege === "insert") return from.insert(values).select();
    if (privilege === "update")
      return from.update(values).match(match).select();
    return from.delete().match(match).select();
  };
}

// Invitation redemption answers every failure with the same status, as in
// the PGlite denial suite (a caller's own block adds only its retry time).
const uniformFailure = (data) =>
  typeof data === "object" &&
  ["failed", "blocked"].includes(data.status) &&
  Object.keys(data).every((k) => ["status", "retryAt"].includes(k));
const empty = (r) =>
  r.code !== null ||
  r.data === null ||
  (Array.isArray(r.data) && r.data.length === 0) ||
  uniformFailure(r.data);

await withVaultFixtures(async (fx) => {
  const { maple, birch, sam, riley, former, stranger, alex } = fx;
  const seeded = await seed(fx);

  // A revoked persona: Alex signs in again on a second device (a separate
  // Auth session) and signs out everywhere else from there. The first
  // device keeps its still-unexpired access token, now for a dead session.
  const device = localClient();
  await signIn(device, alex.email);
  checked(await device.auth.signOut({ scope: "others" }));
  const revoked = alex.client;

  const ids = {
    household: maple,
    owner: sam.id,
    expense: seeded.expense,
    income: seeded.income,
    invitation: seeded.invitation,
    invitationToken: seeded.token,
    member: alex.id,
    vault: seeded.vault,
    move: seeded.move,
  };
  const random = () => ({
    household: randomUUID(),
    owner: randomUUID(),
    expense: randomUUID(),
    income: randomUUID(),
    invitation: randomUUID(),
    invitationToken: randomBytes(32).toString("hex"),
    member: randomUUID(),
    vault: randomUUID(),
    move: randomUUID(),
  });
  const before = await fingerprint(sam, maple);
  const personas = {
    stranger: stranger.client,
    former: former.client,
    revoked,
  };

  const calls = [
    ...Object.entries(functions)
      .filter(([, f]) => !f.exempt)
      .map(([sig, f]) => [sig, (c) => functionCall(sig, f.args(c))]),
    ...Object.entries(tables)
      .filter(([, t]) => !t.exempt)
      .flatMap(([table, t]) =>
        ["select", "insert", "update", "delete"]
          .filter((p) => t[p])
          .map((p) => [`${table} ${p}`, (c) => tableCall(table, p, t[p](c))]),
      ),
  ];

  for (const [persona, client] of Object.entries(personas)) {
    for (const [label, build] of calls) {
      const victim = await dataApi(client, build({ target: maple, ids }));
      const r = random();
      const control = await dataApi(
        client,
        build({ target: r.household, ids: r }),
      );
      assert.deepEqual(
        { status: victim.status, code: victim.code },
        { status: control.status, code: control.code },
        `${label} as ${persona}`,
      );
      assert.ok(empty(victim), `${label} as ${persona} revealed data`);
    }
  }

  // Riley owns Birch and is a stranger to Maple: mixing must fail too.
  for (const [sig, f] of Object.entries(functions)) {
    if (f.exempt || !f.mixes) continue;
    const mixed = await dataApi(
      riley.client,
      functionCall(sig, f.args({ target: birch, ids })),
    );
    const control = await dataApi(
      riley.client,
      functionCall(sig, f.args({ target: birch, ids: random() })),
    );
    assert.deepEqual(
      { status: mixed.status, code: mixed.code },
      { status: control.status, code: control.code },
      `${sig} mixed`,
    );
  }

  // App routes: same status and body for the victim and a random household.
  for (const [persona, client] of Object.entries({
    stranger: stranger.client,
    former: former.client,
  })) {
    const { data } = await client.auth.getUser();
    const cookie = await cookieHeader(client);
    for (const route of Object.values(routes)) {
      if (route.public) continue;
      const post = (household, recordIds) =>
        fetch(app + route.path, {
          method: "POST",
          redirect: "manual",
          headers: { origin: app, "content-type": "application/json", cookie },
          body: JSON.stringify({
            household,
            pageUserId: data.user.id,
            ...route.body({ target: household, ids: recordIds }),
          }),
        }).then(async (r) => ({
          status: r.status,
          body: await r.text(),
          cache: r.headers.get("cache-control"),
        }));
      const victim = await post(maple, ids);
      const r = random();
      const control = await post(r.household, r);
      assert.deepEqual(victim, control, `${route.path} as ${persona}`);
      assert.match(victim.cache ?? "", /private, no-store/);
    }
  }

  assert.deepEqual(await fingerprint(sam, maple), before);
  console.log(
    "Isolation: every Data API entry and household route matched a random ID for stranger, former, revoked and mixed callers. Maple unchanged.",
  );
});
