import { createHash, randomBytes, randomUUID } from "node:crypto";
import { checked, localClient, signIn, stepUp } from "./local-client.mjs";

// Synthetic 003 identities on the local stack only. localClient() refuses any
// non-local API or Mailpit. Never print tokens, amounts or emails.
async function actor(clients, label) {
  const client = localClient();
  clients.push(client);
  const email = `${label}-${randomUUID()}@example.test`;
  await signIn(client, email);
  const { user } = checked(await client.auth.getUser());
  if (!user?.email_confirmed_at || user.email !== email) {
    throw new Error("Local fixture identity was not verified");
  }
  return { client, id: user.id, email };
}

async function join(owner, target, guest) {
  const token = randomBytes(32).toString("hex");
  checked(
    await owner.client.rpc("issue_invitation", {
      target,
      recipient: guest.email,
      token_digest: createHash("sha256").update(token).digest("hex"),
    }),
  );
  const joined = checked(
    await guest.client.rpc("redeem_invitation_v2", { token }),
  );
  if (joined?.household !== target)
    throw new Error("Local fixture membership failed");
}

async function household(owner, name) {
  const { id } = checked(
    await owner.client
      .from("households")
      .insert({ name, time_zone: "UTC" })
      .select("id")
      .single(),
  );
  return id;
}

// Maple's account total is $2,584.95 today: a dated opening for today keeps
// the figures in the US1 examples without changing the local clock.
async function openMaple(sam, maple) {
  const preview = checked(
    await sam.client.rpc("preview_opening", {
      target: maple,
      command: { date: today(), cents: "258495" },
    }),
  );
  checked(
    await sam.client.rpc("set_opening", {
      target: maple,
      command: {
        requestId: randomUUID(),
        date: today(),
        cents: "258495",
        expectedVersion: preview.version,
        revision: preview.revision,
        today: preview.today,
      },
    }),
  );
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

// Maple: Sam owns, Alex is a member. Birch: Riley owns, Alex is a member.
// Former is removed from Maple with a live session. Stranger belongs nowhere.
export async function withVaultFixtures(run) {
  const clients = [];
  try {
    const sam = await actor(clients, "sam");
    const alex = await actor(clients, "alex");
    const riley = await actor(clients, "riley");
    const former = await actor(clients, "former");
    const stranger = await actor(clients, "stranger");
    const maple = await household(sam, "Maple");
    const birch = await household(riley, "Birch");
    await join(sam, maple, alex);
    await join(riley, birch, alex);
    await join(sam, maple, former);
    await stepUp(sam.client);
    checked(
      await sam.client.rpc("remove_member", {
        target: maple,
        member_id: former.id,
      }),
    );
    await openMaple(sam, maple);
    return await run({ maple, birch, sam, alex, riley, former, stranger });
  } finally {
    await Promise.all(
      clients.map(async (client) => {
        await client.auth.signOut({ scope: "local" });
      }),
    );
  }
}
