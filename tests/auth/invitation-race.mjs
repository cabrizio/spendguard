import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { localClient, checked, signIn, stepUp } from "./local-client.mjs";

const owner = localClient(),
  guest = localClient();
const recipient = `guest-${crypto.randomUUID()}@example.test`;
await signIn(owner, `owner-${crypto.randomUUID()}@example.test`);
await signIn(guest, recipient);
try {
  const { id: target } = checked(
    await owner
      .from("households")
      .insert({ name: "Race test" })
      .select("id")
      .single(),
  );
  const token = randomBytes(32).toString("hex");
  checked(
    await owner.rpc("issue_invitation", {
      target,
      recipient,
      token_digest: createHash("sha256").update(token).digest("hex"),
    }),
  );
  // 003: redemption answers with a status so failures can be throttled.
  const outcome = (r) => checked(r).status;
  const redeem = () => guest.rpc("redeem_invitation_v2", { token });
  const responses = await Promise.all([redeem(), redeem()]);
  assert.deepEqual(responses.map(outcome).sort(), ["failed", "joined"]);
  assert.equal(
    responses.map(checked).find((r) => r.status === "joined").household,
    target,
  );
  const members = checked(await owner.rpc("household_access", { target }));
  assert.equal(members.length, 1);
  assert.equal(members[0].kind, "member");
  await stepUp(owner);
  checked(
    await owner.rpc("remove_member", {
      target,
      member_id: members[0].entry_id,
    }),
  );
  assert.equal(outcome(await redeem()), "failed");
  assert.equal(
    checked(await guest.from("households").select("id").eq("id", target))
      .length,
    0,
  );
  // Revocation and acceptance must also be mutually exclusive.
  const second = randomBytes(32).toString("hex");
  const invitation_id = checked(
    await owner.rpc("issue_invitation", {
      target,
      recipient,
      token_digest: createHash("sha256").update(second).digest("hex"),
    }),
  );
  await stepUp(owner);
  const [accept, revoke] = await Promise.all([
    guest.rpc("redeem_invitation_v2", { token: second }),
    owner.rpc("revoke_invitation", { target, invitation_id }),
  ]);
  const joined = outcome(accept) === "joined";
  assert.equal(joined || revoke.status === 204, true);
  assert.equal(!joined || revoke.status === 409, true);
  const remaining = checked(await owner.rpc("household_access", { target }));
  assert.deepEqual(
    remaining.map((r) => r.kind),
    joined ? ["member"] : [],
  );
  console.log(
    "Exactly one concurrent redemption succeeded. Revocation race, removal and replay checks passed.",
  );
} finally {
  await Promise.all(
    [owner, guest].map((client) => client.auth.signOut({ scope: "local" })),
  );
}
