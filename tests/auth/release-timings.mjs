import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  checked,
  cookieHeader,
  localClient,
  signIn,
  stepUp,
} from "./local-client.mjs";
import { withVaultFixtures } from "./vault-fixtures.mjs";

// 003 T036/T055: measure the release timings on the local stack against
// `npm run dev:local`. Prints durations and pass/fail only, never amounts,
// tokens, codes or email bodies.
const app = "http://127.0.0.1:3000";
const mailpit = "http://127.0.0.1:54324/api/v1";
const operator = "ops@example.test";
const seconds = (ms) => (ms / 1000).toFixed(1) + " s";
const results = [];
const record = (criterion, what, value, ok) => {
  results.push({ criterion, what, value, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${criterion} ${what}: ${value}`);
};

async function messages(to) {
  const query = encodeURIComponent(`to:${to}`);
  const response = await fetch(`${mailpit}/search?query=${query}`, {
    redirect: "error",
  });
  return (await response.json()).messages;
}
const snapshot = async (to) => new Set((await messages(to)).map((m) => m.ID));

// Wait for a new message by unseen ID (robust to container clock skew).
async function arrival(to, subject, seen, started, about = null) {
  const limit = 300000;
  while (Date.now() - started < limit) {
    for (const m of await messages(to)) {
      if (seen.has(m.ID) || !m.Subject.includes(subject)) continue;
      const full = await (
        await fetch(`${mailpit}/message/${m.ID}`, { redirect: "error" })
      ).json();
      // Only the event being timed, not a setup event delivered late.
      if (about && !full.Text.includes(about)) continue;
      seen.add(m.ID);
      return { ms: Date.now() - started, text: full.Text };
    }
    await delay(500);
  }
  return null;
}
const clean = (text) => !/\$\s?\d|https?:\/\/|[0-9a-f]{64}/i.test(text);

async function route(client, path, body) {
  const response = await fetch(app + path, {
    method: "POST",
    redirect: "manual",
    headers: {
      origin: app,
      "content-type": "application/json",
      cookie: await cookieHeader(client),
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.text() };
}

async function invite(owner, target, email) {
  const token = randomBytes(32).toString("hex");
  checked(
    await owner.rpc("issue_invitation", {
      target,
      recipient: email,
      token_digest: createHash("sha256").update(token).digest("hex"),
    }),
  );
  return token;
}

await withVaultFixtures(async ({ maple, sam, alex, riley }) => {
  // SC-008: each access change reaches the owner within five minutes, with
  // no amount or link. Trigger all, then wait for all.
  const guest = localClient();
  const guestEmail = `guest-${randomUUID()}@example.test`;
  await signIn(guest, guestEmail);
  const prober = localClient();
  await signIn(prober, `prober-${randomUUID()}@example.test`);
  const ownerSeen = await snapshot(sam.email);
  const pending = [];
  const timed = (subject, about, run) => async () => {
    const started = Date.now();
    await run();
    pending.push({ subject, about, started });
  };
  const token = await invite(sam.client, maple, guestEmail);
  await timed("Someone joined Maple", guestEmail, async () =>
    checked(await guest.rpc("redeem_invitation_v2", { token })),
  )();
  await timed("A member left Maple", guestEmail, async () =>
    checked(await guest.rpc("leave_household", { target: maple })),
  )();
  const misuse = await invite(sam.client, maple, `x-${randomUUID()}@e.test`);
  await timed(
    "Repeated failed invitation attempts for Maple",
    null,
    async () => {
      for (let i = 0; i < 3; i++)
        await prober.rpc("redeem_invitation_v2", { token: misuse });
    },
  )();
  for (const { subject, about, started } of pending) {
    const got = await arrival(sam.email, subject, ownerSeen, started, about);
    record(
      "SC-008",
      subject.replace(/ Maple$| for Maple$/, ""),
      got ? seconds(got.ms) : "not delivered",
      !!got && got.ms < 300000 && clean(got.text),
    );
  }

  // SC-006: 100 identical submissions of one move and one vault purchase.
  const vault = randomUUID();
  checked(
    await sam.client.rpc("create_goal_vault", {
      target: maple,
      command: {
        requestId: randomUUID(),
        id: vault,
        name: "Timing",
        category: "other",
        targetCents: "100000",
      },
    }),
  );
  const date = new Date().toISOString().slice(0, 10);
  const move = { requestId: randomUUID(), id: randomUUID(), vault };
  const purchase = { requestId: randomUUID(), id: randomUUID(), vault };
  for (const [label, fn, command] of [
    [
      "move",
      "move_goal_vault",
      { ...move, direction: "in", date, amountCents: "5000" },
    ],
    [
      "vault purchase",
      "create_purchase",
      {
        ...purchase,
        date,
        category: "Leisure",
        payee: "Timing",
        amountCents: "1000",
      },
    ],
  ]) {
    const answers = [];
    for (let batch = 0; batch < 10; batch++)
      answers.push(
        ...(await Promise.all(
          Array.from({ length: 10 }, () =>
            sam.client.rpc(fn, { target: maple, command }),
          ),
        )),
      );
    const ok = answers.filter((a) => !a.error).length;
    const ids = new Set(answers.filter((a) => !a.error).map((a) => a.data?.id));
    const view = checked(
      await sam.client.rpc("vault_snapshot", {
        target: maple,
        query: { vault },
      }),
    );
    const rows = view.detail.rows.filter((h) => h.id === command.id).length;
    record(
      "SC-006",
      `100 identical ${label} submissions`,
      `${ok} answered, ${rows} recorded`,
      rows === 1 && ids.size <= 1,
    );
  }

  // SC-005: a removed member is denied on the very next request, both on the
  // Data API and on an app route.
  await stepUp(sam.client);
  const before = await route(alex.client, "/vaults/snapshot", {
    household: maple,
    pageUserId: alex.id,
  });
  assert.equal(before.status, 200, "Alex reads Maple before removal");
  const removedAt = Date.now();
  checked(
    await sam.client.rpc("remove_member", {
      target: maple,
      member_id: alex.id,
    }),
  );
  const api = await alex.client.rpc("vault_snapshot", {
    target: maple,
    query: {},
  });
  const after = await route(alex.client, "/vaults/snapshot", {
    household: maple,
    pageUserId: alex.id,
  });
  record(
    "SC-005",
    "next request after removal",
    `Data API ${api.data === null ? "denied" : "allowed"}, route ${after.status}, ${seconds(Date.now() - removedAt)}`,
    api.data === null && after.status === 403,
  );
  const removed = await arrival(
    sam.email,
    "A member was removed from Maple",
    ownerSeen,
    removedAt,
    alex.email,
  );
  record(
    "SC-008",
    "A member was removed",
    removed ? seconds(removed.ms) : "not delivered",
    !!removed && clean(removed.text),
  );

  // SC-004: 20 denied requests in ten minutes raise one operator alert within
  // five minutes, and every denial matches a random ID's response.
  const opsSeen = await snapshot(operator);
  const random = await route(riley.client, "/vaults/snapshot", {
    household: randomUUID(),
    pageUserId: riley.id,
  });
  let parity = true;
  for (let i = 0; i < 20; i++) {
    const denied = await route(riley.client, "/vaults/snapshot", {
      household: maple,
      pageUserId: riley.id,
    });
    parity &&= denied.status === random.status && denied.body === random.body;
  }
  const probedAt = Date.now();
  record(
    "SC-004",
    "denial responses match a random ID",
    `${random.status} x20`,
    parity,
  );
  const alert = await arrival(
    operator,
    "repeated denied requests",
    opsSeen,
    probedAt,
  );
  record(
    "SC-004",
    "operator alert after 20 denials",
    alert ? seconds(alert.ms) : "not delivered",
    !!alert && alert.ms < 300000 && clean(alert.text),
  );
  await Promise.all(
    [guest, prober].map((c) => c.auth.signOut({ scope: "local" })),
  );
});

const failed = results.filter((r) => !r.ok);
console.log(
  failed.length
    ? `${failed.length} timing check(s) failed`
    : "All release timings within limits",
);
process.exitCode = failed.length ? 1 : 0;
