import { createHash, randomBytes, randomUUID } from "node:crypto";
import { checked, localClient, signIn, stepUp } from "./local-client.mjs";

async function actor(clients) {
  const client = localClient();
  clients.push(client);
  const email = `cash-${randomUUID()}@example.test`;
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

async function household(name, clients) {
  const owner = await actor(clients);
  const { id } = checked(
    await owner.client
      .from("households")
      .insert({ name, time_zone: "UTC" })
      .select("id")
      .single(),
  );
  const member = await actor(clients);
  await join(owner, id, member);
  const formerMember = await actor(clients);
  await join(owner, id, formerMember);
  // Keep the removed user's session active to test access after revocation.
  await stepUp(owner.client);
  checked(
    await owner.client.rpc("remove_member", {
      target: id,
      member_id: formerMember.id,
    }),
  );
  const stranger = await actor(clients);
  return { id, owner, member, formerMember, stranger };
}

// Each run uses new ordinary accounts. Sign out even if setup only partly succeeds.
export async function withCashFixtures(run) {
  const clients = [];
  try {
    const maple = await household("Maple", clients);
    const cedar = await household("Cedar", clients);
    return await run({ maple, cedar });
  } finally {
    await Promise.all(
      clients.map(async (client) => {
        checked(await client.auth.signOut({ scope: "local" }));
      }),
    );
  }
}
