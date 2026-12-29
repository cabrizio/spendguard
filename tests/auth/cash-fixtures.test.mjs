import assert from "node:assert/strict";
import { test } from "node:test";
import { withCashFixtures } from "./cash-fixtures.mjs";
import { checked } from "./local-client.mjs";

test("two local households have independent owners, members, former members and strangers", async () => {
  const identities = new Set();
  const clients = [];
  await withCashFixtures(async ({ maple, cedar }) => {
    assert.ok(maple.id !== cedar.id);
    for (const home of [maple, cedar]) {
      for (const role of ["owner", "member", "formerMember", "stranger"]) {
        const { client, id } = home[role];
        clients.push(client);
        const { user } = checked(await client.auth.getUser());
        assert.ok(user.email_confirmed_at && user.id === id);
        identities.add(id);
        const visible = checked(
          await client.from("households").select("id, owner_id"),
        );
        if (role === "owner" || role === "member") {
          assert.equal(visible.length, 1);
          assert.ok(
            visible[0].id === home.id && visible[0].owner_id === home.owner.id,
          );
        } else {
          assert.equal(visible.length, 0);
        }
      }
      const access = checked(
        await home.owner.client.rpc("household_access", { target: home.id }),
      );
      assert.equal(access.length, 1);
      assert.ok(
        access[0].kind === "member" && access[0].entry_id === home.member.id,
      );
    }
    assert.equal(identities.size, 8);
  });
  for (const client of clients) {
    assert.ok(checked(await client.auth.getSession()).session === null);
  }
});
