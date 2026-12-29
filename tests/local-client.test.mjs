import assert from "node:assert/strict";
import { test } from "node:test";
import { localPublishableKey } from "./auth/local-client.mjs";

test("live fixtures fail closed on nonlocal services and unsafe keys", () => {
  const local = {
    API_URL: "http://127.0.0.1:54321",
    MAILPIT_URL: "http://127.0.0.1:54324",
    PUBLISHABLE_KEY: "sb_publishable_example",
  };
  assert.equal(localPublishableKey(local), local.PUBLISHABLE_KEY);
  for (const change of [
    { API_URL: "https://remote.example.test" },
    { API_URL: "http://127.0.0.1:54321@remote.example.test" },
    { MAILPIT_URL: "https://remote.example.test" },
    { MAILPIT_URL: undefined },
    { PUBLISHABLE_KEY: "sb_secret_example" },
  ]) {
    assert.throws(() => localPublishableKey({ ...local, ...change }), {
      message: "Expected local Supabase, Mailpit and a publishable key",
    });
  }
});
